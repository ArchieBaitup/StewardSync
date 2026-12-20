# StewardSync architecture

Status: **Agreed** (20 December 2026). See [docs/research/FEASIBILITY.md](docs/research/FEASIBILITY.md) for the API evidence behind these choices.

## 1. Components

```
                ┌───────────────┐      ┌──────────────────────┐
 Browser ──────►│ web (Next.js) │─────►│ api (NestJS)         │
                └───────────────┘      │  REST + RBAC + audit │
                                       └─────────┬────────────┘
                                                 │ enqueue
                       ┌──────────────┐   ┌──────▼──────┐
                       │  PostgreSQL  │◄──┤ Redis/BullMQ│
                       │  (RLS)       │   └──┬───────┬──┘
                       └──────▲───────┘      │       │
                              │        ┌─────▼──┐ ┌──▼──────────────┐
                              └────────┤ worker │ │ pwsh-worker     │
                                       │ (Node) │ │ EXO + PnP       │
                                       └───┬────┘ └──┬──────────────┘
                     ChurchSuite/CharitySuite, Graph, Google APIs, Exchange Online
```

| Service | Role |
|---|---|
| `web` | Next.js (App Router), React, TypeScript, Tailwind, shadcn/ui. Talks only to `api`. Never holds provider tokens. |
| `api` | NestJS. Login (OIDC), sessions, RBAC, tenant scoping, configuration, enqueuing jobs, and audit writes. |
| `worker` | Node process (`apps/worker`) using the shared `packages/runtime`. Runs syncs, admin actions, retries and approvals through BullMQ, plus the scheduler and housekeeping. |
| `pwsh-worker` | A small PowerShell 7 container running Exchange Online and PnP cmdlets with certificate app-only auth. It consumes a narrow, typed job queue (`exo.setEmailAddresses`, `exo.dlMember`, `spo.requestPersonalSite`). There's no shell access from user input: each job type maps to one fixed script with validated parameters. |
| `postgres` | PostgreSQL 16 with Row-Level Security. |
| `redis` | Queues, per-organisation locks, scheduler claims and API rate-limit counters. |
| `proxy` | Caddy (automatic HTTPS) in front of `web` and `api`. |

**Stack decision.** We'll keep the brief's preferred stack, with two changes:
1. **pnpm monorepo** (`apps/web`, `apps/api`, `apps/worker`, `apps/pwsh-worker`, and `packages/core`, `db`, `integrations`, `engine`, `runtime`), so the sync engine and provider modules are shared libraries with their own tests.
2. **A PowerShell sidecar.** The feasibility work shows Graph can't manage Exchange aliases or distribution lists. We use it rather than wait for the preview Exchange Admin API.

### Pinned versions (December 2026)

Node 22, TypeScript 6.0 (not 7.x yet, because NestJS needs `emitDecoratorMetadata`), NestJS 12, Prisma 7.10 with the `pg` driver adapter, Vitest 5 with SWC, and pnpm 10.

## 2. Multi-tenancy

- Every tenant-owned table has `organisation_id`. **Postgres RLS** policies enforce `organisation_id = current_setting('app.org_id')`. The API and worker open each unit of work in a transaction that runs `SET LOCAL app.org_id`. The app's DB role is not the table owner and has no `BYPASSRLS`, so a missing `WHERE` clause can't leak data.
- Platform-owner screens read through `SECURITY DEFINER` functions (`platform_overview` and others) that return only aggregated, non-personal metrics, unless a **support access grant** (time-limited, reason recorded, audited, and visible to the customer) is active.
- **As built:** the policies live in `packages/db/prisma/migrations/*_rls`. `withTenant()` sets `app.org_id` with `set_config(..., true)` inside each transaction. Organisations can't be created by the app role. `audit_event` is protected by grants and a trigger: the app role can't update or delete rows, and the owner can only delete through two narrow functions (`purge_audit_before` for retention, `platform_delete_organisation` for offboarding), which set an opt-in flag the trigger checks. Every tenant table has a cascading foreign key to `organisation`. Cross-tenant membership lookup goes through one `SECURITY DEFINER` function, `memberships_for_user`.
- Queue jobs carry `organisation_id`, and the worker sets the RLS context from it. Concurrency is limited per tenant so one customer can't starve the others.
- Secrets use envelope encryption. Each organisation has its own data key, encrypted by a master key (env or file in v1, KMS or Vault later). Provider secrets and iCal URLs are stored encrypted. Decryption happens only on the server (the API for connection tests and one-time reveals, the worker for runs), never in the browser.

## 3. Data model (core tables)

```
organisation(id, name, slug, status, plan, region, created_at)
source_connection(id, org, kind[churchsuite|charitysuite], base_url, client_id, secret_enc, scopes, health, last_ok_at)
cloud_connection(id, org, kind[m365|google], tenant_ref, credential_ref, config jsonb, health)

person(id, org, display_label, status[managed|unmanaged|excluded], excluded_reason)
-- one row per real human; the anchor that matching links everything to
source_record(id, org, connection_id, record_type[contact|user|child], external_id, person_id?, 
              cached jsonb (minimal), image_uploaded_at, modified_at, seen_at, is_deleted)
cloud_identity(id, org, connection_id, external_id (immutable objectId/Google id), person_id?,
               upn_or_primary, aliases text[], account_enabled, managed_by_us bool, created_by_us bool, seen_at)
identity_link(id, org, person_id, source_record_id | cloud_identity_id, method[saved|stable_id|admin|email|alias|suggested],
              confidence, status[active|suggested|rejected], decided_by, decided_at)

attribute_policy(id, org, attribute, authority[source|cloud|platform|configurable], target, overrides jsonb)
username_policy(id, org, cloud_connection_id, domain, pattern, collision_strategy)

source_tag(id, org, external_id, name, is_smart, ...)
cloud_group(id, org, connection_id, external_id, type[security|m365|dl|mail_security|google], is_dynamic)
tag_group_mapping(id, org, source_tag_id, cloud_group_id, direction[s2c|c2s|bi|manual], create_missing)

rule(id, org, name, priority, enabled, trigger jsonb, conditions jsonb, actions jsonb, version)
managed_resource(id, org, kind[membership|licence|alias|account|calendar|photo], cloud_identity_id, target_ref,
                 owner_rule_id | owner_mapping_id, applied_at)
-- the ledger of what WE own; removal only ever touches rows here

sync_run(id, org, scope, trigger[schedule|manual|portal], status, dry_run, stats jsonb, started_at, finished_at)
change_plan_item(id, org, run_id, op, target, before jsonb, after jsonb, reason, status, error, requires_approval)
approval(id, org, run_id, kind[every_change|mass_change|rename|high_risk], requested_at, decided_by, decision)

portal_user(id, org?, idp, subject, email, status)    -- org null = platform staff
role_assignment(id, org, portal_user_id, role, scope jsonb)  -- scope e.g. group ids for Group Manager
audit_event(id, org, actor, action, target, result, detail jsonb, ip, at)  -- append-only, no secrets
```

The `cached` columns hold only what matching and rules need (names, emails, tag ids and the image timestamp). We don't replicate the source database.

## 4. Identity matching

Matching is its own stage, and its output is **links**, never changes.

Order of precedence:
1. **Existing active link** (stable external IDs on both sides). Never re-evaluated automatically.
2. **Administrator decision.** Approved or rejected pairs are remembered.
3. **Exact email**: source `email` equals cloud UPN, primary SMTP or an alias. Auto-links only if it's unique on both sides.
4. **Configurable attribute** (for example an employee ID custom field mapped to `employeeId`). Auto-links only if unique.
5. **Suggestions** (name similarity, the personal email stored on the cloud account): *suggestion only*, with a confidence score. **Never auto-linked.**

A record linked to more than one cloud identity per provider, or two people claiming one identity, becomes a **conflict** for review. "Intentionally unmanaged" is a person status that rules skip. Linking never renames anything. Renames are a separate, explicitly approved change-plan item.

## 5. Synchronisation engine

Desired-state reconciliation for each organisation, run by the scheduler (twice daily by default), from the portal (one person, one group or everything), or by retries.

```
fetch source ─► completeness check ─► normalise ─► match ─► evaluate rules
   ─► desired state ─► fetch actual cloud state ─► diff ─► change plan
   ─► safety gates ─► execute (idempotent ops, per-provider rate limits) ─► verify ─► ledger + audit
```

- **Completeness check:** abort if the source returns zero or far fewer records than last time, if a mapped tag is missing, or if any page failed. Removals are never computed from partial data.
- **Safety gates:** if the destructive operations (disable, licence removal, membership removal) exceed a threshold (for example 10% of managed people or N absolute), the destructive part is held for an **approval** while additive changes go ahead.
- **Ownership:** removals act only on `managed_resource` rows. A member added by hand isn't in the ledger, so it's never removed.
- **One-way sync, source wins (D12):** there is no two-way sync. Microsoft Graph and the Google Directory API give no reliable per-attribute "last changed" time for users or group memberships, so "newest wins" can't be decided safely; the source (CharitySuite or ChurchSuite) therefore always wins. Cloud-side edits to source-owned details are overwritten on the next sync, and details set to "Don't update it" are left alone. The only writes to the source are explicit: the D5 email write-back and "group → tag" mappings an administrator creates on purpose. Legacy `bidirectional` mappings were migrated to `source_to_cloud` and the database refuses new ones. If a trustworthy timestamp becomes available for a detail, it can be added as a per-detail exception, with the source still winning ties.
- **Idempotency:** each plan item has a deterministic key (`org:op:target:value`). Execution checks actual state first. Retries use exponential backoff and respect `Retry-After`.
- **Dry run:** the same pipeline, which stops after "change plan" and shows it in the portal.
- **Offboarding default:** remove rule-owned memberships and licences, then disable (or suspend in Google). We never delete accounts, mailboxes or OneDrive data automatically.

Provider modules implement one interface (`listUsers`, `getUser`, `createUser`, `updateUser`, `setEnabled`, `listGroups`, `addMember`, `removeMember`, `assignLicence`, `setAliases`, `setPhoto` and so on), with a capability map so the engine knows, for example, that DL membership goes to the PowerShell worker and that smart tags are read-only.

## 6. Authentication and authorisation

- **Portal login** only through OIDC: Microsoft Entra (multi-tenant), Google, and ChurchSuite or CharitySuite OIDC (users only, not contacts or children). We keep no local passwords. MFA is enforced by the identity provider, and we check the `amr` claim where it's available for step-up on high-risk actions.
- **As built (slice 2):** `openid-client` 6 with PKCE, state and nonce, carried in a 10-minute AES-GCM sealed cookie. Entra uses the `organizations` endpoint with per-tenant issuer validation. Entra users are keyed on `tid:oid` and their invites are matched on the UPN, because the `email` claim isn't guaranteed verified. Google invites are matched only on a verified email. Unknown identities are admitted only by atomically claiming an invite (`claim_invites`, SECURITY DEFINER), and there's no self sign-up. Sign-in through ChurchSuite or CharitySuite OIDC needs an OAuth app in each customer account, so it comes later with per-organisation credentials. Mutating requests need an allowed `Origin` (or `Referer`) as CSRF defence.
- Sessions are httpOnly, Secure, SameSite=Lax cookies with server-side session records (only a SHA-256 hash of the token is stored). CSRF defence is the Origin check, plus SameSite. Rate limiting is per IP, in one-minute Redis windows: 600 a minute overall and 30 a minute on sign-in routes, failing open if Redis is down.
- **Roles:** Platform Owner, Organisation Administrator, Identity Administrator, Group Manager (scoped to groups), Helpdesk Operator and Read-Only Auditor. A Custom role (a permission set) is planned, not built. Permissions are fine-grained strings (`identity.disable`, `mfa.tap.create` and so on) checked in a NestJS guard together with the tenant scope.
- **Attribute authority** is enforced in the API. If the source owns `name`, the edit endpoint refuses and says "change this in CharitySuite".
- **High-risk permissions** (`mfa.manage`, `roles.manage`, `integrations.manage`, `approvals.decide`, `support.manage`) need a sign-in within the last 15 minutes. That's step-up based on `auth_time`, because checking the `amr` claim isn't built yet. Disabling an account, removing an MFA method and turning off Google 2SV also need a typed reason. Everything is audited. StewardSync never renames accounts.

### Provider credentials (least privilege)

- **Microsoft:** one multi-tenant Entra app for StewardSync. Each customer grants admin consent. Graph calls use the app's client secret, and the PowerShell worker uses its certificate. Application permissions: `User.ReadWrite.All`, `Group.ReadWrite.All`, `GroupMember.ReadWrite.All`, `Organization.Read.All`, `LicenseAssignment.ReadWrite.All`, `ProfilePhoto.ReadWrite.All`, `UserAuthenticationMethod.ReadWrite.All` (optional, used only if MFA features are on), `Calendars.ReadWrite` (optional), `Exchange.ManageAsApp` plus the Exchange Recipient Administrator role, and SharePoint `Sites.FullControl.All` only if OneDrive pre-provisioning is on. The onboarding wizard shows each permission and why it's needed. Optional features ask for permissions separately.
  - **Connecting a tenant (D13).** Two entry points share one flow under `/api/connect/m365`: the portal button (a 15-minute sealed ticket for a signed-in organisation admin) and a **shareable consent link** (`/connect/microsoft?t=<orgId>.<256-bit secret>`, SHA-256 stored in `m365_consent_link`, single use, 7 days, or 14 from the platform console, revocable). The flow is: (1) OIDC sign-in with the provisioning app (`openid profile`, PKCE, nonce) to read `tid` from a verified ID token; (2) admin consent at `/{tid}/v2.0/adminconsent` with `/.default`; (3) on return, the `tenant` parameter must equal the signed-in `tid` (Microsoft says not to trust it alone), the link is marked used, and the tenant is bound. A partial unique index on `cloud_connection(tenant_ref) WHERE kind='m365'` stops a tenant being attached to two organisations. The flow state lives in a sealed, path-scoped, HttpOnly cookie. The consenting admin's sign-in name is audited.
- **Google:** a StewardSync service account with domain-wide delegation, authorised by the customer for listed scopes, impersonating a customer-created admin with a **custom admin role** (users, groups, OUs, licences). Calendar scope is optional.
- **Source:** a customer-created API user with only the scopes it needs (`addressbook.read`, `addressbook.write` if write-back is on, `users.read`, `account`).

## 7. Runtime (as built)

- **Packages.**
  - `packages/integrations`: the CharitySuite and ChurchSuite client (rate-limited, retrying), Graph, the Google Directory, Licensing and Calendar APIs, the iCal parser, and the typed PowerShell job contracts.
  - `packages/engine`: pure functions for matching, username generation, rules and the planner.
  - `packages/runtime`: import, plan, persist, execute, approvals, actions, retries, scheduler and retention, used by both the API and the worker.
- **Queues.** BullMQ queue `runs` (job id `${type}-${runId}`, with admin actions at priority 1), and queue `pwsh` for the PowerShell worker (the caller waits for the result). A per-organisation Redis lock means one organisation runs one job at a time. A busy organisation's job is delayed rather than failed. On start-up the worker requeues runs left queued and fails runs stuck running for more than 2 hours.
- **Scheduler.** A tick every minute evaluates each active organisation's cron list in Europe/London time, so GMT and BST are both right. Each fire time is claimed once through `SET NX`, catch-up is capped at 6 hours, and schedules more frequent than every 30 minutes are rejected.
- **Plan and execute.** Every change is a `change_item` with its owner (`rule`, `mapping` or `manual`) and an idempotency key.
  - Safety gates: an incomplete source drops all destructive items, a fall of half or more in eligible people (from at least 10) holds the run, and more removals than the mass-change threshold hold it.
  - A held run waits in `awaiting_approval`. Approving it resumes the run, and rejecting it cancels the destructive part.
  - **Approval mode** (`organisation_settings.approval_mode`, D11). `every_change` (the default) holds every item of a real sync behind one `every_change` approval. `decideChanges` (`POST /orgs/:id/runs/:runId/changes/decide` with `itemIds` or `all: true`) moves items to `planned` or `skipped` and queues a resume; the run stays `awaiting_approval` until nothing is held, then its approval closes. Approving the run's approval in the sync centre releases everything at once. `automatic` behaves as before: only mass-change and rule-level gates hold. Dry runs never wait. When a new real sync starts, older runs still waiting are closed and their undecided items skipped, because the new plan supersedes them. Resume jobs get unique ids so a run can be resumed after each decision; the per-organisation lock keeps them in order.
  - Failed items can be retried as a new run.
- **Admin choices stick.** An admin's manual disable writes `admin_hold` to the account ledger, so rules don't re-enable the account. An admin unlink is remembered, and matching won't re-link that pair.
- **Exchange app-only auth** needs the tenant's `.onmicrosoft.com` domain. It's captured from Graph (`verifiedDomains.isInitial`) at connection test and passed with every PowerShell job.
- **Support access.** A platform owner with an active, time-limited grant gets the Read-Only Auditor role for that organisation, and any non-GET request is refused.
- **Retention.** Hourly housekeeping wipes expired handover secrets and expired sessions, then applies each organisation's retention (see `docs/compliance/retention-policy.md`).
- **Organisation branding** (D10) lives in `organisation_branding` (RLS like every tenant table, with CHECK constraints on the colour format, the logo size and its type). The API sniffs the logo's bytes and serves it with `nosniff` and a sandboxing CSP. `packages/core/src/brand.ts` derives a light and a dark accent that each keep 4.5:1 contrast; the portal sets them as CSS variables on the org shell.
- **SSO readiness** (D6) is a report (`GET /orgs/:id/reports/sso-readiness`, shown on the Integrations page) comparing each source login's email with the person's organisation account.

## 8. Deployment

- **`docker compose up` runs the whole stack:** Caddy, web (Next.js standalone), api, worker, postgres, redis and the one-shot migrate service. Optional profiles add `pwsh-worker` (`exchange`) and `backup` (`backup`).
- **Caddy** serves the portal and API on one origin (`/api/*` → api), with automatic HTTPS. Only ports 80 and 443 are exposed.
- **Secrets** are files in `./secrets` (master key, Google service-account key, Microsoft certificate and its password, owner DB password), mounted as Docker secrets. `scripts/init-secrets.sh` creates them.
- **Backups.** Nightly `pg_dump` encrypted with age to a public key, kept for 30 days in `BACKUP_DIR`, then copied off-site by the operator. `infra/backup/restore.sh` restores them; a round trip was tested (row counts, RLS flags, grants). Redis is treated as rebuildable.
- **Hosting target:** a UK VPS at first. Images are stateless, so a later move to managed Postgres and a container platform is straightforward.
- Full instructions: [docs/deployment.md](docs/deployment.md).

## 9. Open architecture questions

See ROADMAP.md, section "Open questions".
