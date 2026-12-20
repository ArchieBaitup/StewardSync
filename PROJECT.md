# StewardSync: product requirements and decisions

Working name: **StewardSync**. It's an identity provisioning platform that connects **CharitySuite and ChurchSuite** to **Microsoft 365 and Google Workspace**. It's a multi-tenant SaaS, run commercially by the project owner, using neutral (not church-specific) terminology.

First customer: **Kidz Klub Brighton and Hove** (UK charity, CharitySuite, both clouds).

Related docs: [ARCHITECTURE.md](ARCHITECTURE.md) · [ROADMAP.md](ROADMAP.md) · [Feasibility](docs/research/FEASIBILITY.md)

## 1. Problem

Small charities keep their people in CharitySuite or ChurchSuite, but create, change and remove Microsoft 365 and Google accounts by hand. That's slow, error-prone, and risky when volunteers leave. Existing tools (SalamanderSoft, Locker) target schools and don't speak CharitySuite.

## 2. Goals for v1 (MVP)

1. Connect one source (CharitySuite or ChurchSuite) and one or both clouds per organisation.
2. **Match existing cloud accounts to people without changing them**, through an identity-matching centre.
3. Provision accounts from **tag-based rules** (for example Volunteers get an account, adult supporters don't), with dry run and approvals.
4. Sync **tag-to-group memberships** (source to cloud in v1) and **licences**.
5. Manage **email aliases** with collision checks, and apply naming policy only to new accounts.
6. **Offboard safely:** remove managed access on loss of eligibility, disable without deleting, and use mass-change protection.
7. **Delegated administration** without cloud admin rights, using granular roles.
8. **Audit everything**, and show sync health.
9. Run with Docker on a UK VPS.

Originally out of v1, but built anyway (Archie asked for the whole product on 2026-12-20): cloud-to-source tag sync (two-way sync was later switched off, D12), calendar import, OneDrive pre-provisioning, MFA and helpdesk actions, the SSO readiness report, and the platform console with support access. Still not built: billing, alert emails and CharitySuite or ChurchSuite portal sign-in (see ROADMAP.md).

## 3. Non-negotiable principles

From the brief, section 2:

- **Source is authoritative by default**, with ownership set per attribute and configurable exceptions. Sync is one way (D12): with no reliable timestamp to say which side is newer, the source always wins.
- **Existing identities are preserved.** We never rename UPNs, primary addresses or aliases on linked accounts unless an administrator explicitly approves it. Naming policy applies only to accounts we create.
- **Automation first.** The portal exists for exceptions and oversight.
- **Least privilege.** Staff never need Global Admin or Super Admin, and our own RBAC governs actions.
- **Tenant isolation** at the DB (RLS), API and job layers.
- **No destructive surprises.** We don't delete automatically, we only remove what we own, we gate bulk changes, and we audit every change.
- **Children's records are never read in v1.** The Children module isn't requested or imported. A future child-account feature would need its own DPIA and safeguarding sign-off.

## 4. Default attribute authority

| Attribute | Default authority | Notes |
|---|---|---|
| First name, surname, display name | Source | The portal blocks edits and tells the admin to change it in CharitySuite. |
| Personal contact details | Source | |
| Profile photograph | Source | One-way only. The API can't write photos back. |
| Existing cloud username | Cloud | Never changed on link. |
| New cloud username | Platform | Username policy per domain. |
| Primary email | Configurable | |
| Email aliases | Platform | |
| Group memberships | Configurable per mapping | Only rule-owned memberships are ever removed. |
| Licences | Platform | |
| Account eligibility | Source tags | |
| Calendar | Configurable | Later phase. |

## 5. Key decisions

| # | Decision | Why | Date |
|---|---|---|---|
| D1 | One connector serves CharitySuite and ChurchSuite, with per-tenant base URLs (`api.charitysuite.com` or `api.churchsuite.com`). | They share the v2 API. Tokens are domain-specific. | 2026-12-20 |
| D2 | Reconciliation is the primary sync model, not webhooks. | The source has no webhooks or modified-since filter. | 2026-12-20 |
| D3 | A PowerShell sidecar handles Exchange aliases, distribution lists and OneDrive pre-provisioning. | Graph can't do these. The Exchange Admin API is in preview and limited. | 2026-12-20 |
| D4 | Calendar sync imports events into a dedicated calendar rather than subscribing. | Neither Graph nor the Google Calendar API can subscribe a user to an ICS URL. | 2026-12-20 |
| D5 | When a new cloud account is created, its address is written to the contact's main `email`. The previous personal address is first saved as a contact note (`POST /addressbook/contacts/{id}/notes`). Both steps are audited, and if the note fails the email isn't changed. | Archie's choice: the organisation address becomes the main contact email without losing the personal one. User login emails can't be written. | 2026-12-20 |
| D6 | SSO is a readiness report, not automation. | ChurchSuite SSO is enabled per user in its UI, with no API. | 2026-12-20 |
| D7 | Postgres RLS for tenant isolation. | Defence in depth beyond app-layer filters. | 2026-12-20 |
| D8 | Portal login via OIDC only (Entra, Google, ChurchSuite or CharitySuite users). | No password storage, and MFA comes from the identity provider. | 2026-12-20 |
| D9 | Brand: StewardSync green `#0F5C4D` with amber `#F2A541`, Manrope and Inter, automatic dark mode ([docs/brand](docs/brand/README.md)). | Archie asked for a modern brand package. | 2026-12-20 |
| D10 | Organisations can set a display name, an accent colour (auto-adjusted for AA contrast in both themes) and a raster logo (PNG, JPEG or WebP ≤256 KB, no SVG). "Powered by StewardSync" always shows. | Archie asked for custom branding; the limits keep it readable and safe. | 2026-12-20 |
| D11 | **Approval mode.** By default ("ask before each change") every real sync holds all its planned changes; an administrator approves or rejects them one by one, a selection or all at once. Switched off ("automatic"), syncs apply changes straight away and only the mass-change and rule-level gates hold anything. Changing the mode needs `approvals.decide` and a recent sign-in. A newer sync replaces changes still waiting on an older one. | Archie asked for an approval step that can be turned off for full automation. | 2026-12-20 |
| D12 | **No two-way sync.** The source always wins. "Both ways" tag/group mappings are removed (existing ones become tag → group). Cloud changes are never copied back, except the D5 email write-back and explicit group → tag mappings. | Archie: with no source of truth (date or time stamp), always prefer source to IdP. Neither Graph nor Google exposes a reliable per-attribute modified time. | 2026-12-20 |
| D13 | **Public Microsoft 365 app with consent links.** The provisioning app is multi-tenant and should be publisher verified. Customers connect via a one-time admin consent link that needs no StewardSync account. The tenant is taken from a verified Microsoft sign-in, never from the consent redirect alone, and a tenant can belong to one organisation only. Setup steps: [docs/setup/platform-apps.md](docs/setup/platform-apps.md). | Archie asked for a public app with an admin consent URL so customers can approve access quickly. | 2026-12-20 |

Decisions D1 to D8 were **agreed by Archie on 2026-12-20**, with D5 amended. D9 and D10 follow Archie's branding request the same day, D11 Archie's approval-mode request, D12 Archie's request to turn off two-way sync, and D13 the public Microsoft app.

## 6. Implementation status

As of 20 December 2026, the whole product is built on branch `claude/project-thread-2lytzu` (PR 2 stays open as the container, per Archie's "don't PR anything" instruction). It hasn't run against a live CharitySuite, Microsoft 365 or Google tenant yet. Every provider call is tested against faithful fakes.

| Area | Status |
|---|---|
| Research and feasibility | Done (desk research). Live-tenant checks outstanding. |
| Architecture | Agreed 2026-12-20 |
| Foundation | RLS tenant isolation, RBAC, append-only audit, OIDC sign-in (Microsoft, Google), invites, sessions, CSRF Origin check, rate limiting |
| Source connector | CharitySuite and ChurchSuite: contacts, users, tags, memberships, write-back (D5 note-then-email), connection test |
| Cloud connectors | Microsoft Graph (users, groups, licences, photos, auth methods, TAP, calendars); Exchange and PnP via the PowerShell worker; Google Directory, Licensing and Calendar |
| Engine | Matching (stable ids, email, aliases, suggestions never auto-linked), username policy, rules, planner with ownership ledger, admin hold, safety gates |
| Runtime | Queues, per-organisation locks, scheduler (Europe/London), approvals, retries, admin actions, one-time credential handover, retention |
| Brand | Brand book, logo files and design tokens in `docs/brand`; design system artifact; portal restyled with dark mode |
| Organisation branding | Name, accent colour and logo per organisation (Settings → Branding), tested |
| Portal | Next.js: dashboard, people, matching centre, tags and groups, rules editor, sync centre, credentials, integrations (including SSO readiness), settings, members and access, audit log, platform console |
| Operations | Docker Compose with Caddy HTTPS, encrypted backups with a tested restore, operator CLIs (`create-organisation`, `platform-owner`, `delete-organisation`, `seed:demo`), CI |
| Compliance | Draft UK GDPR set in `docs/compliance` (needs legal review); setup guides in `docs/setup` |
| Tests | 137 passing: core 13, integrations 12, engine 22, runtime 27, PowerShell worker 3, API 60 (integration tests against real Postgres and Redis) |
