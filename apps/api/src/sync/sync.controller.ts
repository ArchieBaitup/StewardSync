import { Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { createRetryRun, createRun, decideApproval, decideChanges } from "@stewardsync/runtime";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, UUID } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";
import { RuntimeService } from "../runtime/runtime.service";

/** Sync centre and approvals (brief sections 16 and 17). */
@Controller("orgs/:orgId")
@UseGuards(SessionGuard, OrgAccessGuard)
export class SyncController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: RuntimeService,
    private readonly audit: AuditService,
  ) {}

  @Get("runs")
  @RequirePermission("sync.read")
  async runs(@Param("orgId") orgId: string, @Query() query: unknown) {
    const q = parse(z.object({ kind: z.enum(["sync", "action"]).optional(), status: z.string().max(30).optional(), take: z.coerce.number().int().min(1).max(200).default(50), before: z.string().datetime().optional() }), query);
    return this.prisma.tenant(orgId, (tx) =>
      tx.syncRun.findMany({
        where: { ...(q.kind ? { kind: q.kind } : {}), ...(q.status ? { status: q.status as never } : {}), ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) },
        orderBy: { createdAt: "desc" },
        take: q.take,
        include: { _count: { select: { items: true } } },
      }),
    );
  }

  @Get("runs/:runId")
  @RequirePermission("sync.read")
  async run(@Param("orgId") orgId: string, @Param("runId") runId: string, @Query() query: unknown) {
    if (!UUID.test(runId)) throw new NotFoundException();
    const q = parse(z.object({ status: z.enum(["planned", "held", "applied", "failed", "skipped"]).optional(), skip: z.coerce.number().int().min(0).default(0), take: z.coerce.number().int().min(1).max(500).default(200) }), query);
    return this.prisma.tenant(orgId, async (tx) => {
      const run = await tx.syncRun.findUnique({ where: { id: runId } });
      if (!run) throw new NotFoundException();
      const where = { runId, ...(q.status ? { status: q.status } : {}) };
      const [items, counts, approvals] = await Promise.all([
        tx.changeItem.findMany({ where, orderBy: { seq: "asc" }, skip: q.skip, take: q.take }),
        tx.changeItem.groupBy({ by: ["status"], where: { runId }, _count: true }),
        tx.approval.findMany({ where: { runId } }),
      ]);
      // The ledger owner tag is internal.
      const clean = items.map((i) => {
        const { __owner, ...target } = (i.target ?? {}) as Record<string, unknown>;
        return { ...i, target, owner: __owner ?? null };
      });
      return { run, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])), approvals, items: clean };
    });
  }

  @Post("runs")
  @RequirePermission("sync.run")
  async start(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(z.object({ dryRun: z.boolean().default(false) }).strict(), body ?? {});
    const busy = await this.prisma.tenant(orgId, (tx) => tx.syncRun.count({ where: { kind: "sync", status: { in: ["queued", "running"] }, scope: { equals: {} } } }));
    if (busy) throw new ConflictException("A sync is already queued or running.");
    const run = await createRun(this.prisma.client, orgId, { trigger: "manual", dryRun: b.dryRun, requestedBy: req.principal!.userId });
    await this.runtime.enqueue({ organisationId: orgId, runId: run.id, type: "sync" });
    await this.audit.record(orgId, { actor: req.principal!, action: b.dryRun ? "sync.dry_run" : "sync.start", result: "success", targetType: "sync_run", targetId: run.id, ip: req.ip });
    return { runId: run.id };
  }

  @Post("changes/:itemId/retry")
  @RequirePermission("sync.run")
  async retry(@Param("orgId") orgId: string, @Param("itemId") itemId: string, @Req() req: Request) {
    if (!UUID.test(itemId)) throw new NotFoundException();
    const run = await createRetryRun(this.prisma.client, orgId, itemId, req.principal!.userId);
    await this.runtime.enqueue({ organisationId: orgId, runId: run.id, type: "retry" });
    await this.audit.record(orgId, { actor: req.principal!, action: "change.retry", result: "success", targetType: "change_item", targetId: itemId, detail: { runId: run.id }, ip: req.ip });
    return { runId: run.id };
  }

  @Get("approvals")
  @RequirePermission("sync.read")
  approvals(@Param("orgId") orgId: string, @Query() query: unknown) {
    const q = parse(z.object({ status: z.enum(["pending", "approved", "rejected", "expired"]).default("pending") }), query);
    return this.prisma.tenant(orgId, (tx) => tx.approval.findMany({ where: { status: q.status }, orderBy: { requestedAt: "desc" }, take: 100 }));
  }

  @Post("approvals/:approvalId/decide")
  @RequirePermission("approvals.decide")
  async decide(@Param("orgId") orgId: string, @Param("approvalId") approvalId: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(approvalId)) throw new NotFoundException();
    const b = parse(z.object({ approve: z.boolean() }).strict(), body);
    const r = await decideApproval(this.prisma.client, orgId, approvalId, req.principal!.userId, b.approve);
    if (r.resume && r.runId) await this.runtime.enqueue({ organisationId: orgId, runId: r.runId, type: "resume" });
    return { ok: true, resumed: r.resume };
  }

  /** Approve or reject held changes one by one, a selection, or all at once. */
  @Post("runs/:runId/changes/decide")
  @RequirePermission("approvals.decide")
  async decideItems(@Param("orgId") orgId: string, @Param("runId") runId: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(runId)) throw new NotFoundException();
    const b = parse(
      z
        .object({ itemIds: z.array(z.string().regex(UUID)).min(1).max(500).optional(), all: z.literal(true).optional(), approve: z.boolean() })
        .strict()
        .refine((x) => !!x.itemIds !== !!x.all, "Send either itemIds or all: true."),
      body,
    );
    const r = await decideChanges(this.prisma.client, orgId, runId, { itemIds: b.itemIds ?? null, approve: b.approve, decidedBy: req.principal!.userId });
    await this.runtime.enqueue({ organisationId: orgId, runId, type: "resume" });
    return { ok: true, decided: r.decided, remaining: r.remaining };
  }
}
