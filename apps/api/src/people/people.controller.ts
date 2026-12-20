import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Patch, Query, Req, UseGuards } from "@nestjs/common";
import type { Prisma } from "@stewardsync/db";
import { createRun } from "@stewardsync/runtime";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, UUID } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";
import { RuntimeService } from "../runtime/runtime.service";

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["managed", "unmanaged", "excluded"]).optional(),
  tag: z.string().max(40).optional(),
  account: z.enum(["any", "none", "m365", "google"]).default("any"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});

const StatusBody = z.object({ status: z.enum(["managed", "unmanaged", "excluded"]), reason: z.string().trim().max(500).optional() }).strict();

/** The fields of a source record the portal shows. The iCal URL never leaves the server. */
const SOURCE_SELECT = { id: true, recordType: true, externalId: true, firstName: true, lastName: true, email: true, mobile: true, tagIds: true, siteIds: true, status: true, userType: true, imageUrl: true, seenAt: true, missingSince: true, icalUrlEnc: true } as const;
const IDENTITY_SELECT = { id: true, provider: true, externalId: true, username: true, primaryEmail: true, aliases: true, displayName: true, accountEnabled: true, licences: true, groupIds: true, createdByUs: true, missingSince: true, orgUnitPath: true } as const;

@Controller("orgs/:orgId")
@UseGuards(SessionGuard, OrgAccessGuard)
export class PeopleController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: RuntimeService,
    private readonly audit: AuditService,
  ) {}

  @Get("people")
  @RequirePermission("people.read")
  async list(@Param("orgId") orgId: string, @Query() query: unknown) {
    const q = parse(ListQuery, query);
    const where: Prisma.PersonWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { OR: [{ displayName: { contains: q.q, mode: "insensitive" } }, { sourceRecords: { some: { email: { contains: q.q, mode: "insensitive" } } } }, { cloudIdentities: { some: { username: { contains: q.q, mode: "insensitive" } } } }] } : {}),
      ...(q.tag ? { sourceRecords: { some: { recordType: "contact", tagIds: { has: q.tag } } } } : {}),
      ...(q.account === "none" ? { cloudIdentities: { none: {} } } : q.account === "m365" || q.account === "google" ? { cloudIdentities: { some: { provider: q.account } } } : {}),
    };
    return this.prisma.tenant(orgId, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.person.count({ where }),
        tx.person.findMany({
          where,
          orderBy: { displayName: "asc" },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          include: {
            sourceRecords: { where: { recordType: "contact" }, select: { externalId: true, email: true, tagIds: true, missingSince: true } },
            cloudIdentities: { select: { id: true, provider: true, username: true, accountEnabled: true, createdByUs: true } },
          },
        }),
      ]);
      return { total, page: q.page, pageSize: q.pageSize, people: rows };
    });
  }

  @Get("people/:personId")
  @RequirePermission("people.read")
  async get(@Param("orgId") orgId: string, @Param("personId") personId: string) {
    if (!UUID.test(personId)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const person = await tx.person.findUnique({ where: { id: personId }, include: { sourceRecords: { select: SOURCE_SELECT }, cloudIdentities: { select: IDENTITY_SELECT } } });
      if (!person) throw new NotFoundException();
      const identityIds = person.cloudIdentities.map((i) => i.id);
      const externalIds = person.cloudIdentities.map((i) => i.externalId);
      const contactIds = person.sourceRecords.filter((r) => r.recordType === "contact").map((r) => r.externalId);
      const [links, managed, changes, calendars, tags, groups] = await Promise.all([
        tx.identityLink.findMany({ where: { personId }, orderBy: { createdAt: "desc" } }),
        tx.managedResource.findMany({ where: { subjectRef: { in: [...externalIds, ...contactIds] } } }),
        tx.changeItem.findMany({ where: { personId }, orderBy: [{ appliedAt: { sort: "desc", nulls: "first" } }], take: 50, include: { run: { select: { id: true, createdAt: true, trigger: true, dryRun: true, kind: true } } } }),
        tx.calendarSync.findMany({ where: { personId }, select: { provider: true, enabled: true, status: true, error: true, lastRunAt: true } }),
        tx.sourceTag.findMany({ select: { externalId: true, name: true } }),
        tx.cloudGroup.findMany({ where: { externalId: { in: person.cloudIdentities.flatMap((i) => i.groupIds) } }, select: { provider: true, externalId: true, name: true } }),
      ]);
      const tagNames = new Map(tags.map((t) => [t.externalId, t.name]));
      return {
        ...person,
        sourceRecords: person.sourceRecords.map(({ icalUrlEnc, ...r }) => ({ ...r, hasCalendarFeed: Boolean(icalUrlEnc), tags: r.tagIds.map((id) => ({ id, name: tagNames.get(id) ?? id })) })),
        links: links.filter((l) => identityIds.includes(l.cloudIdentityId) || l.status !== "active"),
        managed,
        changes,
        calendars,
        groups,
      };
    });
  }

  /**
   * SSO readiness. ChurchSuite and CharitySuite match a Microsoft or Google
   * sign-in to a user by email, and SSO is switched on per user in their
   * admin screens (not through the API). This lists each source login and
   * whether its email matches the person's organisation account.
   */
  @Get("reports/sso-readiness")
  @RequirePermission("people.read")
  async ssoReadiness(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, async (tx) => {
      const users = await tx.sourceRecord.findMany({
        where: { recordType: "user", missingSince: null },
        select: { id: true, firstName: true, lastName: true, email: true, personId: true, person: { select: { cloudIdentities: { where: { missingSince: null }, select: { provider: true, primaryEmail: true, username: true, accountEnabled: true } } } } },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      });
      const rows = users.map((u) => {
        const ids = u.person?.cloudIdentities ?? [];
        const email = u.email?.toLowerCase() ?? null;
        const match = ids.find((i) => i.accountEnabled && email && [i.primaryEmail, i.username].some((x) => x?.toLowerCase() === email));
        const status = !u.personId ? "not_linked" : ids.length === 0 ? "no_cloud_account" : match ? "ready" : "email_mismatch";
        return { name: `${u.firstName} ${u.lastName}`.trim(), personId: u.personId, sourceEmail: u.email, cloudEmail: match?.primaryEmail ?? ids[0]?.primaryEmail ?? ids[0]?.username ?? null, provider: match?.provider ?? ids[0]?.provider ?? null, status };
      });
      const summary = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
      return { summary, rows };
    });
  }

  /** Managed, unmanaged (StewardSync leaves them alone) or excluded (never provisioned). */
  @Patch("people/:personId")
  @RequirePermission("identity.link")
  async setStatus(@Param("orgId") orgId: string, @Param("personId") personId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(StatusBody, body);
    if (!UUID.test(personId)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const before = await tx.person.findUnique({ where: { id: personId } });
      if (!before) throw new NotFoundException();
      const after = await tx.person.update({ where: { id: personId }, data: { status: b.status, statusReason: b.reason ?? null } });
      await this.audit.record(orgId, { actor: req.principal!, action: "person.status", result: "success", targetType: "person", targetId: personId, detail: { from: before.status, to: b.status, reason: b.reason }, ip: req.ip }, tx);
      return after;
    });
  }

  /** Reconcile one person now (portal "Sync now"). */
  @Post("people/:personId/sync")
  @RequirePermission("sync.run")
  async syncOne(@Param("orgId") orgId: string, @Param("personId") personId: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(personId)) throw new NotFoundException();
    const dryRun = parse(z.object({ dryRun: z.boolean().default(false) }).strict(), body ?? {}).dryRun;
    const exists = await this.prisma.tenant(orgId, (tx) => tx.person.count({ where: { id: personId } }));
    if (!exists) throw new NotFoundException();
    const run = await createRun(this.prisma.client, orgId, { trigger: "portal", dryRun, scope: { personIds: [personId] }, requestedBy: req.principal!.userId });
    await this.runtime.enqueue({ organisationId: orgId, runId: run.id, type: "sync" });
    return { runId: run.id };
  }

  /** Cloud accounts not linked to anyone, for the matching centre. */
  @Get("identities")
  @RequirePermission("people.read")
  async identities(@Param("orgId") orgId: string, @Query() query: unknown) {
    const q = parse(z.object({ unlinked: z.enum(["true", "false"]).optional(), q: z.string().trim().max(100).optional(), provider: z.enum(["m365", "google"]).optional(), take: z.coerce.number().int().min(1).max(500).default(100) }), query);
    return this.prisma.tenant(orgId, (tx) =>
      tx.cloudIdentity.findMany({
        where: {
          missingSince: null,
          ...(q.unlinked === "true" ? { personId: null } : {}),
          ...(q.provider ? { provider: q.provider } : {}),
          ...(q.q ? { OR: [{ username: { contains: q.q, mode: "insensitive" } }, { displayName: { contains: q.q, mode: "insensitive" } }, { primaryEmail: { contains: q.q, mode: "insensitive" } }] } : {}),
        },
        select: { ...IDENTITY_SELECT, personId: true },
        orderBy: { username: "asc" },
        take: q.take,
      }),
    );
  }
}

export { BadRequestException };
