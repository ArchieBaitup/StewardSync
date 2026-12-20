import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "../generated/prisma/client";

export { PrismaClient, Prisma };
export * from "../generated/prisma/enums";
export type * from "../generated/prisma/models";

export type TenantTx = Prisma.TransactionClient;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

/**
 * Run `fn` in a transaction scoped to one organisation. Row-Level Security
 * policies read `app.org_id`, so every query inside sees only that tenant's
 * rows. `set_config(..., true)` is transaction-local, so pooled connections
 * never leak the setting to the next request.
 */
export async function withTenant<T>(
  prisma: PrismaClient,
  organisationId: string,
  fn: (tx: TenantTx) => Promise<T>,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  if (!UUID_RE.test(organisationId)) {
    throw new Error("withTenant: organisationId must be a UUID");
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.org_id', ${organisationId}, true)`;
    return fn(tx);
  }, { timeout: options.timeoutMs ?? 15_000, maxWait: 10_000 });
}
