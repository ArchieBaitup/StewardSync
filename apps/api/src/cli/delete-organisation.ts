/**
 * Platform-operator command for customer offboarding: permanently delete an
 * organisation and all of its data. The organisation must be suspended
 * first, and the slug is typed twice. Runs with the owner connection.
 *
 * This does not touch the customer's Microsoft 365, Google or CharitySuite
 * data: accounts StewardSync created stay where they are.
 *
 *   node dist/cli/delete-organisation.js --slug kidz-klub --confirm kidz-klub
 */
import { parseArgs } from "node:util";
import { createPrismaClient } from "@stewardsync/db";

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { slug: { type: "string" }, confirm: { type: "string" } } });
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url || !values.slug || !values.confirm) {
    console.error("Usage: MIGRATION_DATABASE_URL=... delete-organisation --slug S --confirm S");
    process.exit(2);
  }
  const db = createPrismaClient(url);
  try {
    const org = await db.organisation.findUnique({ where: { slug: values.slug } });
    if (!org) { console.error("No organisation with that slug."); process.exit(1); }
    const [row] = await db.$queryRaw<{ slug: string }[]>`SELECT platform_delete_organisation(${org.id}::uuid, ${values.confirm}) AS slug`;
    console.log(`Deleted organisation ${row!.slug} (${org.id}) and all of its data. Remove it from off-site backups as they age out of retention.`);
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) void main();
