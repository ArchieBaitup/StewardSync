/**
 * Portal permissions. Every API route declares the permission it needs and
 * the API checks it against the caller's roles in that organisation.
 * See ARCHITECTURE.md section 6.
 */
export const PERMISSIONS = [
  "organisation.read",
  "organisation.update",
  "roles.read",
  "roles.manage",
  "audit.read",
  "integrations.read",
  "integrations.manage",
  "people.read",
  "identity.link",
  "identity.disable",
  "identity.enable",
  "identity.aliases.manage",
  "identity.password.reset",
  "identity.sessions.revoke",
  "mfa.manage",
  "groups.read",
  "groups.manage",
  "licences.manage",
  "rules.read",
  "rules.manage",
  "sync.read",
  "sync.run",
  "approvals.decide",
  "credentials.reveal",
  "support.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type RoleName =
  | "organisation_admin"
  | "identity_admin"
  | "group_manager"
  | "helpdesk_operator"
  | "read_only_auditor";

const READ: Permission[] = [
  "organisation.read",
  "roles.read",
  "audit.read",
  "integrations.read",
  "people.read",
  "groups.read",
  "rules.read",
  "sync.read",
];

export const ROLE_PERMISSIONS: Record<RoleName, ReadonlySet<Permission>> = {
  organisation_admin: new Set<Permission>(PERMISSIONS),
  identity_admin: new Set<Permission>([
    ...READ,
    "identity.link",
    "identity.disable",
    "identity.enable",
    "identity.aliases.manage",
    "identity.password.reset",
    "identity.sessions.revoke",
    "mfa.manage",
    "groups.manage",
    "licences.manage",
    "sync.run",
    "credentials.reveal",
  ]),
  group_manager: new Set<Permission>(["organisation.read", "people.read", "groups.read", "groups.manage"]),
  helpdesk_operator: new Set<Permission>([
    "organisation.read",
    "people.read",
    "groups.read",
    "sync.read",
    "identity.password.reset",
    "identity.sessions.revoke",
    "identity.enable",
    "credentials.reveal",
  ]),
  read_only_auditor: new Set<Permission>(READ),
};

/** Permissions that also need a recent sign-in (step-up). */
export const HIGH_RISK: ReadonlySet<Permission> = new Set<Permission>([
  "mfa.manage",
  "roles.manage",
  "integrations.manage",
  "approvals.decide",
  "support.manage",
]);

export const STEP_UP_MAX_AGE_SECONDS = 15 * 60;

export function permissionsFor(roles: readonly RoleName[]): Set<Permission> {
  const out = new Set<Permission>();
  for (const r of roles) for (const p of ROLE_PERMISSIONS[r]) out.add(p);
  return out;
}

export function hasPermission(roles: readonly RoleName[], permission: Permission): boolean {
  return roles.some((r) => ROLE_PERMISSIONS[r].has(permission));
}
