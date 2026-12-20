# Security overview

This is written for a customer's trustees and IT contacts. It describes the controls that exist in the code today.

## Tenant isolation
- Every table that holds customer data carries `organisation_id`. Postgres **Row-Level Security** restricts each transaction to one organisation.
- The application connects as a role that doesn't own the tables and has no `BYPASSRLS`, so a bug in a query can't read another organisation's rows.
- Automated tests try to read across organisations and must fail.

## Sign-in and access control
- Portal sign-in uses Microsoft or Google (OpenID Connect with PKCE), and access is by **invite only**. A Microsoft invite must match the person's sign-in name, and a Google invite must match their verified email.
- StewardSync stores no portal passwords.
- Sessions are opaque random tokens, and only a SHA-256 hash is stored. Cookies are `HttpOnly`, `Secure` and `SameSite=Lax`. Every state-changing request is checked against the portal's own origin (CSRF protection).
- **Roles:** Organisation Administrator, Identity Administrator, Group Manager (limited to chosen groups), Helpdesk Operator, Read-Only Auditor. Permissions are checked on the server for every request.
- **High-risk actions need a recent sign-in** (within 15 minutes): managing MFA methods and Temporary Access Passes, changing roles, changing integrations, deciding approvals and managing support access.
- **The operator has no standing access to customer data.** An organisation admin grants time-limited, read-only support access. It's recorded in the audit log and can be revoked at any time.

## Secrets
- Customer API secrets and one-time credentials are encrypted with AES-256-GCM using a **per-organisation data key**, which is itself encrypted by a platform master key held outside the database.
- Tokens for Microsoft, Google and CharitySuite or ChurchSuite exist only in the server's memory. They're never sent to the browser and never logged.
- Microsoft access uses the operator's multi-tenant app with the customer's admin consent. Exchange tasks use certificate authentication. Google uses domain-wide delegation that the customer authorises and can revoke.

## Safe automation
- **Dry run.** Every change is planned first, and any run can be a dry run.
- **Approval before each change (default).** A sync lists its planned changes and waits until an administrator approves or rejects them, one by one or all at once. Organisations can switch this off for fully automatic syncs; that switch needs an administrator who signed in within the last 15 minutes, and is audited.
- **Mass-change protection.** If a run would remove access from more people than the threshold, or the eligible population suddenly halves, it stops for approval.
- **Incomplete-data protection.** If the source system returns an error or partial data, all removals are dropped from that run.
- **Never rename, never delete.** Existing usernames and addresses are kept. Leavers are disabled, never deleted. Accounts StewardSync didn't create, or that an admin changed by hand, are recorded as manual and aren't touched by rules.
- Every change is idempotent and recorded per person, with its result. Failed changes can be retried.

## Audit
- The audit log is **append-only**: the application can't update or delete it, and neither can the database owner outside two narrow functions (retention purge and offboarding).
- It records who did what, when and from where, with secrets removed.

## Infrastructure
- **Docker Compose on a single UK-hosted server.** Only HTTPS is exposed, through Caddy, with automatic certificates, HSTS and security headers.
- **Containers run as non-root.** Postgres and Redis aren't reachable from outside.
- **Backups.** Nightly encrypted backups (age, with a public-key recipient whose private key is kept off the server), 30-day retention, and a tested restore procedure.
- **CI** runs type checks and the full test suite (unit tests plus integration tests against real Postgres and Redis) on every change.

## Known gaps (tracked in ROADMAP.md)
- No external penetration test yet.
- Alert emails aren't sent yet (no email provider configured).
- No MFA requirement is enforced on portal sign-in itself. It relies on the customer's Microsoft or Google sign-in policies, which should require MFA.
- Single-server deployment: no high availability. Recovery is from backup.

## Operator checklist (quarterly)
- Test a restore from an off-site backup and record the date and result.
- Review platform owners and active support grants.
- Apply OS, Docker image and dependency updates (`pnpm audit`).
- Rotate the Microsoft app secret and certificate before they expire.
