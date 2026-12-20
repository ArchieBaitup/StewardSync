import { describe, expect, it } from "vitest";
import { PERMISSIONS, hasPermission, permissionsFor } from "./rbac";
import { redactDetail } from "./audit";

describe("rbac", () => {
  it("organisation admins hold every permission", () => {
    for (const p of PERMISSIONS) expect(hasPermission(["organisation_admin"], p)).toBe(true);
  });

  it("read-only auditors cannot change anything", () => {
    const perms = permissionsFor(["read_only_auditor"]);
    for (const p of perms) expect(p.endsWith(".read")).toBe(true);
  });

  it("helpdesk operators cannot disable accounts or manage MFA", () => {
    expect(hasPermission(["helpdesk_operator"], "identity.disable")).toBe(false);
    expect(hasPermission(["helpdesk_operator"], "mfa.manage")).toBe(false);
    expect(hasPermission(["helpdesk_operator"], "identity.password.reset")).toBe(true);
  });

  it("group managers cannot read audit or manage roles", () => {
    expect(hasPermission(["group_manager"], "audit.read")).toBe(false);
    expect(hasPermission(["group_manager"], "roles.manage")).toBe(false);
  });

  it("no role means no permission", () => {
    expect(hasPermission([], "organisation.read")).toBe(false);
  });
});

describe("redactDetail", () => {
  it("removes secret-looking keys at any depth", () => {
    expect(
      redactDetail({ name: "x", nested: { clientSecret: "s", list: [{ access_token: "t", ok: 1 }] }, ical_url: "u" }),
    ).toEqual({ name: "x", nested: { clientSecret: "[redacted]", list: [{ access_token: "[redacted]", ok: 1 }] }, ical_url: "[redacted]" });
  });
});
