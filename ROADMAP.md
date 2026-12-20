# StewardSync roadmap

Last updated 20 December 2026.

## Phases

Phases 3 to 7 together make up the **MVP** for Kidz Klub Brighton and Hove.

| Phase | Scope | Status |
|---|---|---|
| 1. Research and feasibility | Official API review and feasibility matrix ([FEASIBILITY.md](docs/research/FEASIBILITY.md)) | ✅ Desk research done. Live checks pending. |
| 2. Architecture | [ARCHITECTURE.md](ARCHITECTURE.md) | 🟡 Proposed, awaiting review |
| 3. Foundation | Monorepo, Docker Compose, Postgres with RLS, Prisma, NestJS API, Next.js shell, OIDC login, organisations, RBAC, audit log, CI | ⬜ |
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

- 2026-12-20: Feasibility research, and proposed architecture and PRD.

## Outstanding work and blockers

| Item | Blocks | Owner |
|---|---|---|
| Agree the architecture and decisions D1 to D8 in PROJECT.md | Phase 3 | Archie |
| CharitySuite **test** API user for Kidz Klub (or a sandbox account) | Phase 4 live testing | Archie |
| Microsoft 365 **test tenant** (a developer tenant is fine) and Kidz Klub tenant details (P1 licence or not, SKUs) | Phase 5 live testing | Archie |
| Google Workspace test domain and edition | Phase 7 | Archie |
| Sample user `ical_url` from CharitySuite to inspect | Calendar design | Archie |
| Hosting choice (UK VPS provider) and a domain name | First deployment | Archie |

## Open questions

1. **Product name and domain.** Is "StewardSync" the commercial name?
2. **Source email write-back:** for new accounts, should the cloud address go into a custom field (recommended), or overwrite the contact's main email?
3. **Mass-change threshold** default: 10% of managed people or 25 people, whichever is lower?
4. **Offboarding grace period:** disable immediately at the next sync, or after N days of lost eligibility?
5. **Who logs into the portal at Kidz Klub**, and with which identity provider?
6. **Licensing in Microsoft:** direct assignment, or group-based (needs Entra ID P1)?
7. Is the **PnP PowerShell** dependency (community-maintained) acceptable for OneDrive pre-provisioning, or do we rely on OneDrive self-provisioning at first sign-in?
8. **CharitySuite and ChurchSuite partnership:** the brief targets commercial resale. Should we check ChurchSuite's API terms for third-party SaaS use?
