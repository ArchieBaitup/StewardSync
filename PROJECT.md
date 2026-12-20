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

Not in v1: cloud-to-source and bidirectional tag sync, calendar import, OneDrive pre-provisioning, MFA actions, SSO readiness, billing, and the platform-owner console beyond basics. They're in ROADMAP.md.

## 3. Non-negotiable principles

From the brief, section 2:

- **Source is authoritative by default**, with ownership set per attribute and configurable exceptions.
- **Existing identities are preserved.** We never rename UPNs, primary addresses or aliases on linked accounts unless an administrator explicitly approves it. Naming policy applies only to accounts we create.
- **Automation first.** The portal exists for exceptions and oversight.
- **Least privilege.** Staff never need Global Admin or Super Admin, and our own RBAC governs actions.
- **Tenant isolation** at the DB (RLS), API and job layers.
- **No destructive surprises.** We don't delete automatically, we only remove what we own, we gate bulk changes, and we audit every change.
- **Children's records are excluded by default.** The Children module isn't read unless an administrator explicitly enables it.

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

Decisions D1 to D8 were **agreed by Archie on 2026-12-20**, with D5 amended.

## 6. Implementation status

| Area | Status |
|---|---|
| Research and feasibility | Done (desk research). Live-tenant checks outstanding. |
| Architecture | Agreed 2026-12-20 |
| Foundation (Phase 3) | Slice 1 implemented and tested: tenant isolation (RLS), RBAC, audit, API skeleton, Docker Compose. Login not yet built. |
