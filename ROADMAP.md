# StewardSync roadmap

Last updated 20 December 2026 (whole product built).

## Phases

On 2026-12-20, Archie asked for the whole product to be built end to end, without slice-by-slice PRs. Every phase below is now built and tested against fakes. **What's left is mostly live verification**, which needs real test accounts (see Blockers).

| Phase | Scope | Status |
|---|---|---|
| 1. Research and feasibility | [FEASIBILITY.md](docs/research/FEASIBILITY.md) | ✅ Desk research. Live checks pending. |
| 2. Architecture | [ARCHITECTURE.md](ARCHITECTURE.md) | ✅ Agreed 2026-12-20 |
| 3. Foundation | Monorepo, Compose, RLS, Prisma, API, portal, OIDC, RBAC, audit, CI | ✅ |
| 4. Source connector | CharitySuite and ChurchSuite: connection test, contacts, users, tags, memberships, D5 write-back | ✅ Fakes only |
| 5. Microsoft 365 | Consent flow, users, groups, SKUs, matching centre, people directory | ✅ Fakes only |
| 6. Engine and rules | Planner, rule editor, dry run, approvals, mass-change protection, scheduler, writes | ✅ |
| 7. Google Workspace | DWD, matching, provisioning, groups, aliases, suspend, OUs, licences | ✅ Fakes only |
| 8. Advanced sync | Bidirectional tag sync, photos, calendar import, SSO readiness report, OneDrive, Exchange DLs and aliases | ✅ Fakes only. PowerShell worker image not yet built (see below). |
| 9. Delegated admin | Helpdesk actions, session revoke, TAP and MFA, Google 2SV and backup codes, password handover | ✅ Fakes only |
| 10. SaaS operations | Platform console, onboarding, offboarding (`delete-organisation`), support access, retention | ✅ (no billing) |
| 11. Production readiness | Hardening, pen test, restore drill, documentation | 🟡 Docs drafted, restore tested locally. Pen test and live drill outstanding. |

## UK GDPR and compliance workstream

Drafts of every item are in [docs/compliance](docs/compliance/README.md). Each is marked for professional legal review before the first live sync.

| Item | Status |
|---|---|
| Roles analysis and lawful basis | Drafted ([roles.md](docs/compliance/roles.md)) |
| Data inventory and minimisation | Matches build ([data-inventory.md](docs/compliance/data-inventory.md)) |
| DPIA pre-filled for Kidz Klub | Drafted, needs the customer's completion and sign-off |
| Sub-processor register | Drafted, hosting and backup providers still to choose |
| DPA, privacy notice, retention policy | Drafted; retention is enforced in code |
| Security overview, incident response | Drafted |
| Customer setup guides | [docs/setup](docs/setup/README.md) |

## Completed

- 2026-12-20: Feasibility research, PRD and architecture. Architecture agreed, with D5 amended (write the cloud address to the main email, keep the personal email in a note).

- 2026-12-20: Phase 3 slice 1. Postgres RLS tenant isolation, RBAC roles and guard, append-only audit log, NestJS API (health, me, organisation), Docker Compose stack verified end to end, CI workflow. 18 integration tests and 6 unit tests.

- 2026-12-20: Phase 3 slice 2. OIDC sign-in with PKCE, invite-only access, sessions and logout, an Origin-based CSRF check, and a `create-organisation` operator command. 36 API tests.

- 2026-12-20: The whole product (Phases 4 to 10), built after Archie's "create the whole product" instruction.
  - Runtime and worker, PowerShell worker, every API area and the Next.js portal.
  - Full Docker Compose stack behind Caddy HTTPS, verified end to end in Docker with demo data.
  - Encrypted backups with a tested restore.
  - Retention, audit purge and offboarding; the SSO readiness report; rate limiting.
  - Draft UK GDPR documents and setup guides.

- 2026-12-20: Brand package (logo, palette, type, voice in `docs/brand`, plus a design system artifact), portal restyle with dark mode, and per-organisation branding.
- 2026-12-20: Approval mode (D11): ask before each change by default, approve or reject one by one, a selection or all; switch off for fully automatic syncs.
- 2026-12-20: Two-way sync switched off (D12): the source always wins; legacy two-way mappings migrated to tag → group.
- 2026-12-20: Public Microsoft 365 app (D13): one-time admin consent links for customers, verified tenant binding, setup and publisher-verification steps in docs/setup/platform-apps.md.
- 2026-12-20: Simpler Automation rules page: each rule reads as one sentence with an on/off switch; the editor is three steps (who, what they get, name) with tag and group chips, a live match count and advanced options tucked away.

## Outstanding work and blockers

- **Archie to register and publisher-verify the StewardSync Microsoft app** (docs/setup/platform-apps.md, sections A and B). Until then, Microsoft 365 can only be tested against simulated services.

**Blockers (need Archie):**

| Item | Blocks |
|---|---|
| CharitySuite **test** API user for Kidz Klub (or a sandbox account) | Live source testing |
| Microsoft 365 **test tenant** (a developer tenant is fine), and Kidz Klub tenant details (P1 licence or not, SKUs) | Live Microsoft testing |
| Google Workspace test domain and edition | Live Google testing |
| Hosting choice (UK VPS), domain name and off-site backup storage | First deployment; the sub-processor register |
| Platform apps: Entra sign-in app, Entra provisioning app with certificate, Google OAuth client, Google service account ([platform-apps.md](docs/setup/platform-apps.md)) | First real sign-in and sync |
| Legal review of the compliance drafts | First live sync |

**Not built yet:**

| Item | Notes |
|---|---|
| Alert emails | Settings stores the recipients, but there's no email provider. Needs a provider choice (it would be a sub-processor). |
| CharitySuite or ChurchSuite portal sign-in (OIDC) | Needs an OAuth app in each customer account and per-organisation credentials. |
| Custom roles, `amr`-based step-up | Step-up uses sign-in time today. |
| Billing and subscriptions | Out of scope until pricing is decided. |
| PowerShell worker and backup images not built in CI | They couldn't be built in the development sandbox, because its network blocks the Debian and Microsoft package mirrors. Build them once on the server: `docker compose --profile exchange --profile backup build`. |
| Live verification of every provider call | Fakes model the documented APIs. Expect small fixes once real tenants are connected. |
| External penetration test | Before the first paying customer. |

## Open questions

1. **Product name and domain.** Is "StewardSync" the commercial name?
2. **Mass-change threshold** default: 10% of managed people or 25 people, whichever is lower?
3. **Offboarding grace period:** disable immediately at the next sync, or after N days of lost eligibility?
4. **Who logs into the portal at Kidz Klub**, and with which identity provider?
5. **Licensing in Microsoft:** direct assignment, or group-based (needs Entra ID P1)?
6. Is the **PnP PowerShell** dependency (community-maintained) acceptable for OneDrive pre-provisioning, or do we rely on OneDrive self-provisioning at first sign-in?
7. **CharitySuite and ChurchSuite partnership:** the brief targets commercial resale. Should we check ChurchSuite's API terms for third-party SaaS use?
