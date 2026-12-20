import { Injectable, Logger } from "@nestjs/common";
import { redactDetail } from "@stewardsync/core";
import type { Prisma, TenantTx } from "@stewardsync/db";
import type { Principal } from "../auth/principal";
import { PrismaService } from "../prisma/prisma.service";

export interface AuditInput {
  actor: Principal | { system: string };
  action: string;
  result: "success" | "failure" | "denied";
  targetType?: string;
  targetId?: string;
  detail?: Record<string, unknown>;
  ip?: string | undefined;
}

@Injectable()
export class AuditService {
  private readonly log = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Write an audit event. Pass `tx` to write inside the same transaction as
   * the change, so a change is never committed without its audit record.
   */
  async record(organisationId: string, input: AuditInput, tx?: TenantTx): Promise<void> {
    const data = {
      organisationId,
      actorType: "system" in input.actor ? "system" : "portal_user",
      actorId: "system" in input.actor ? input.actor.system : input.actor.userId,
      action: input.action,
      result: input.result,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      detail: input.detail ? (redactDetail(input.detail) as Prisma.InputJsonValue) : undefined,
      ip: input.ip ?? null,
    };
    if (tx) {
      await tx.auditEvent.create({ data });
      return;
    }
    try {
      await this.prisma.tenant(organisationId, (t) => t.auditEvent.create({ data }));
    } catch (err) {
      // Never let an audit failure on a denial mask the denial itself.
      this.log.error(`Failed to write audit event ${input.action}: ${(err as Error).message}`);
    }
  }
}
