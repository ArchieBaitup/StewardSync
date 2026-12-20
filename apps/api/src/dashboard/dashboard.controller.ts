import { Controller, Get, Param, UseGuards } from "@nestjs/common";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { PrismaService } from "../prisma/prisma.service";

@Controller("orgs/:orgId/dashboard")
@UseGuards(SessionGuard, OrgAccessGuard)
export class DashboardController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermission("organisation.read")
  get(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, async (tx) => {
      const weekAgo = new Date(Date.now() - 7 * 86400_000);
      const [people, managed, identities, linked, suggestions, approvals, failed, lastRuns, source, clouds, credentials] = await Promise.all([
        tx.person.count(),
        tx.managedResource.count({ where: { kind: "account" } }),
        tx.cloudIdentity.count({ where: { missingSince: null } }),
        tx.cloudIdentity.count({ where: { missingSince: null, personId: { not: null } } }),
        tx.identityLink.count({ where: { status: "suggested" } }),
        tx.approval.count({ where: { status: "pending" } }),
        tx.changeItem.count({ where: { status: "failed", run: { createdAt: { gt: weekAgo } } } }),
        tx.syncRun.findMany({ where: { kind: "sync" }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, status: true, trigger: true, dryRun: true, createdAt: true, finishedAt: true, stats: true, error: true } }),
        tx.sourceConnection.findFirst({ select: { kind: true, health: true, lastCheckedAt: true, lastError: true } }),
        tx.cloudConnection.findMany({ select: { kind: true, health: true, lastCheckedAt: true, lastError: true } }),
        tx.credentialHandover.count({ where: { secretEnc: { not: null }, revealedAt: null, expiresAt: { gt: new Date() } } }),
      ]);
      return { people, managedAccounts: managed, identities, linkedIdentities: linked, pendingSuggestions: suggestions, pendingApprovals: approvals, failedChanges7d: failed, pendingCredentials: credentials, lastRuns, connections: { source, clouds } };
    });
  }
}
