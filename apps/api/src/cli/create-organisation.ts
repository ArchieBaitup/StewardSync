/**
 * Platform-operator command: create an organisation and invite its first
 * administrator. Runs with the owner connection (MIGRATION_DATABASE_URL),
 * because organisations can't be created by the application role.
 *
 *   node dist/cli/create-organisation.js --name "Kidz Klub Brighton and Hove" \
 *     --slug kidz-klub --admin-email admin@example.org --idp entra
 */
import { parseArgs } from "node:util";
import { createPrismaClient, type PrismaClient } from "@stewardsync/db";

const IDPS = new Set(["entra", "google", "dev"]);
const INVITE_DAYS = 7;

export interface CreateOrganisationInput {
  name: string;
  slug: string;
  adminEmail: string;
  idp: string;
}

export async function createOrganisation(db: PrismaClient, input: CreateOrganisationInput) {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(input.slug)) throw new Error("slug must be lower-case letters, digits and hyphens");
  if (!IDPS.has(input.idp)) throw new Error(`idp must be one of ${[...IDPS].join(", ")}`);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.adminEmail)) throw new Error("admin email is not valid");
  return db.$transaction(async (tx) => {
    const org = await tx.organisation.create({ data: { name: input.name.trim(), slug: input.slug } });
    const invite = await tx.portalInvite.create({
      data: {
        organisationId: org.id,
        idp: input.idp,
        email: input.adminEmail.toLowerCase(),
        role: "organisation_admin",
        createdBy: "platform-cli",
        expiresAt: new Date(Date.now() + INVITE_DAYS * 86400_000),
      },
    });
    await tx.auditEvent.create({
      data: {
        organisationId: org.id,
        actorType: "system",
        actorId: "platform-cli",
        action: "organisation.create",
        result: "success",
        targetType: "organisation",
        targetId: org.id,
        detail: { slug: org.slug, invitedAdmin: { idp: input.idp, email: invite.email } },
      },
    });
    return { org, invite };
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { name: { type: "string" }, slug: { type: "string" }, "admin-email": { type: "string" }, idp: { type: "string" } },
  });
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url || !values.name || !values.slug || !values["admin-email"] || !values.idp) {
    console.error("Usage: MIGRATION_DATABASE_URL=... create-organisation --name N --slug S --admin-email E --idp entra|google");
    process.exit(2);
  }
  const db = createPrismaClient(url);
  try {
    const { org, invite } = await createOrganisation(db, {
      name: values.name,
      slug: values.slug,
      adminEmail: values["admin-email"],
      idp: values.idp,
    });
    console.log(`Created organisation ${org.slug} (${org.id}). ${invite.email} can sign in with ${invite.idp} until ${invite.expiresAt.toISOString()}.`);
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) void main();
