/**
 * Platform-operator command: grant or remove platform-owner status for a
 * portal user who has already signed in at least once. Runs with the owner
 * connection (MIGRATION_DATABASE_URL).
 *
 *   node dist/cli/platform-owner.js --email you@example.org --idp entra [--revoke]
 */
import { parseArgs } from "node:util";
import { createPrismaClient } from "@stewardsync/db";

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { email: { type: "string" }, idp: { type: "string" }, revoke: { type: "boolean", default: false } } });
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url || !values.email || !values.idp) {
    console.error("Usage: MIGRATION_DATABASE_URL=... platform-owner --email E --idp entra|google [--revoke]");
    process.exit(2);
  }
  const db = createPrismaClient(url);
  try {
    const users = await db.portalUser.findMany({ where: { idp: values.idp, email: values.email.toLowerCase() } });
    if (users.length !== 1) {
      console.error(users.length === 0 ? "No portal user with that email has signed in with that provider yet. Invite them to an organisation, let them sign in once, then run this again." : "More than one portal user matches; resolve this in the database.");
      process.exit(1);
    }
    const grant = !values.revoke;
    await db.$transaction([
      db.portalUser.update({ where: { id: users[0]!.id }, data: { isPlatformOwner: grant } }),
      db.portalSession.deleteMany({ where: { portalUserId: users[0]!.id } }),
    ]);
    console.log(`${values.email} is ${grant ? "now" : "no longer"} a platform owner. Their sessions were ended, so they need to sign in again.`);
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) void main();
