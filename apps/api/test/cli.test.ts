import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@stewardsync/db";
import { createOrganisation } from "../src/cli/create-organisation";
import { ownerDb, resetDb } from "./helpers";

describe("create-organisation command", () => {
  let db: PrismaClient;
  beforeAll(() => {
    db = ownerDb();
  });
  afterAll(async () => {
    await db.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(db);
  });

  it("creates the organisation, an admin invite and an audit record", async () => {
    const { org, invite } = await createOrganisation(db, { name: "Kidz Klub", slug: "kidz-klub", adminEmail: "Admin@KK.test", idp: "entra" });
    expect(invite).toMatchObject({ organisationId: org.id, email: "admin@kk.test", role: "organisation_admin", idp: "entra" });
    expect(await db.auditEvent.count({ where: { organisationId: org.id, action: "organisation.create" } })).toBe(1);
  });

  it("validates its input", async () => {
    await expect(createOrganisation(db, { name: "x", slug: "Bad Slug", adminEmail: "a@b.test", idp: "entra" })).rejects.toThrow(/slug/);
    await expect(createOrganisation(db, { name: "x", slug: "ok", adminEmail: "a@b.test", idp: "github" })).rejects.toThrow(/idp/);
    await expect(createOrganisation(db, { name: "x", slug: "ok", adminEmail: "nope", idp: "entra" })).rejects.toThrow(/email/);
    expect(await db.organisation.count()).toBe(0);
  });
});
