# StewardSync roadmap

Last updated 20 December 2026.

## Phases

Phases 3 to 7 together make up the **MVP** for Kidz Klub Brighton and Hove.

| Phase | Scope | Status |
|---|---|---|
| 1. Research and feasibility | Official API review and feasibility matrix ([FEASIBILITY.md](docs/research/FEASIBILITY.md)) | ✅ Desk research done. Live checks pending. |
| 2. Architecture | [ARCHITECTURE.md](ARCHITECTURE.md) | ✅ Agreed 2026-12-20 |
| 3. Foundation | Monorepo, Docker Compose, Postgres with RLS, Prisma, NestJS API, Next.js shell, OIDC login, organisations, RBAC, audit log, CI | 🟡 Slice 1 merged (RLS, RBAC, audit, API, Compose, CI). Slice 2: OIDC sign-in (Microsoft, Google), invites, sessions, CSRF. Next: the Next.js portal shell. |
| 4. Source connector | CharitySuite and ChurchSuite connection wizard, connection test, contacts, users, tags, memberships, normalisation, rate limiting | ⬜ |
| 5. Microsoft 365 (read and match) | Tenant consent, users, groups and SKUs read, **identity-matching centre**, people directory | ⬜ |
| 6. Engine and rules | Reconciliation pipeline, rule builder (tags to create account, group, licence, alias), dry run, approvals, mass-change protection, scheduler, manual runs, M365 writes | ⬜ |
| 7. Google Workspace | DWD setup, matching, provisioning, groups, aliases, suspend and restore, OUs, licences | ⬜ |
| 8. Advanced sync | Bidirectional tag and group sync, photos, calendar import, SSO readiness, OneDrive pre-provisioning, Exchange DLs | ⬜ |
| 9. Delegated admin | Helpdesk actions, session revoke, TAP and MFA (Microsoft), 2SV and backup codes (Google), password workflows | ⬜ |
| 10. SaaS operations | Platform console, onboarding and offboarding, support-access grants, usage metrics, subscription readiness | ⬜ |
| 11. Production readiness | Hardening, pen test, backup and restore drill, documentation set | ⬜ |

Each phase ships as small PRs with tests. Destructive provider operations are only tested against mocks or an explicitly configured test tenant.

## UK GDPR and compliance workstream

This runs alongside the build. Every document must match what's actually built, and each one is flagged for professional legal review.

| Item | When |
|---|---|
| Roles analysis: customer as controller, StewardSync operator as processor (and independent controller for its own account and billing data), Microsoft, Google and hosting as sub-processors | Phase 3 |
| Data inventory and minimisation map (which fields we cache and why) | Phase 4 |
| DPIA template, pre-filled for Kidz Klub (children excluded by default, photos, automated provisioning) | Before the first live sync |
| Sub-processor register (hosting, backup storage, email notifications) | Before the first live sync |
| DPA, privacy notice, retention policy | Before the first paying customer |
| Security overview, access control, encryption and secrets, backup and DR, vulnerability management, incident and breach response, business continuity | Phase 11 (drafts start in Phase 3) |
| Customer docs: onboarding, permissions guide, admin guide, security and DP FAQs, offboarding | Phases 6 to 11 |

## Completed

- 2026-12-20: Feasibility research, PRD and architecture. Architecture agreed, with D5 amended (write the cloud address to the main email, keep the personal email in a note).

- 2026-12-20: Phase 3 slice 1. Postgres RLS tenant isolation, RBAC roles and guard, append-only audit log, NestJS API (health, me, organisation), Docker Compose stack verified end to end, CI workflow. 18 integration tests and 6 unit tests.

- 2026-12-20: Phase 3 slice 2. OIDC sign-in with PKCE, invite-only access, sessions and logout, an Origin-based CSRF check, and a `create-organisation` operator command. 36 API tests.

## Outstanding work and blockers

| Item | Blocks | Owner |
|---|---|---|
| CharitySuite **test** API user for Kidz Klub (or a sandbox account) | Phase 4 live testing | Archie |
| Microsoft 365 **test tenant** (a developer tenant is fine) and Kidz Klub tenant details (P1 licence or not, SKUs) | Phase 5 live testing | Archie |
| Google Workspace test domain and edition | Phase 7 | Archie |
| Sample user `ical_url` from CharitySuite to inspect | Calendar design | Archie |
| Hosting choice (UK VPS provider) and a domain name | First deployment | Archie |
| Entra app registration (multi-tenant) and Google OAuth client for portal sign-in | First real sign-in | Archie (I can write the step-by-step) |

## Open questions

1. **Product name and domain.** Is "StewardSync" the commercial name?
2. **Mass-change threshold** default: 10% of managed people or 25 people, whichever is lower?
3. **Offboarding grace period:** disable immediately at the next sync, or after N days of lost eligibility?
4. **Who logs into the portal at Kidz Klub**, and with which identity provider?
5. **Licensing in Microsoft:** direct assignment, or group-based (needs Entra ID P1)?
6. Is the **PnP PowerShell** dependency (community-maintained) acceptable for OneDrive pre-provisioning, or do we rely on OneDrive self-provisioning at first sign-in?
7. **CharitySuite and ChurchSuite partnership:** the brief targets commercial resale. Should we check ChurchSuite's API terms for third-party SaaS use?
