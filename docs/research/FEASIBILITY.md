# API feasibility assessment

Research date: 20 December 2026. Every claim below links to the official source it came from. Anything not checked against official documentation is marked **Not verified**, and must be confirmed against a real tenant before the feature is built.

Classifications used:

| Code | Meaning |
|---|---|
| ✅ API | Supported by an official API |
| ⚠️ Restricted | Supported with restrictions |
| 🔁 Alternative | Requires an alternative implementation |
| 👤 Admin | Requires administrator intervention |
| ❓ Not verified | Not yet confirmed against official docs or a live tenant |
| ❌ Not supported | No supported way to do it |

## 1. CharitySuite and ChurchSuite (Core API v2)

Key sources:
- [Developer reference](https://developer.churchsuite.com/) and [API authorisation](https://developer.churchsuite.com/auth)
- [OpenAPI specification (v2.123.0)](https://github.com/ChurchSuite/churchsuite-api) (`src/openapi.yaml`, `src/addressbook.yaml`, `src/account.yaml`)
- [OIDC](https://developer.churchsuite.com/oidc)
- [SAML2 SSO](https://support.churchsuite.com/article/708-integrating-with-saml2-sso), [Entra ID SSO](https://support.churchsuite.com/article/641-integrating-with-azure-active-directory), [Google SSO](https://support.churchsuite.com/article/652-integrating-with-google-sso)

### Headline findings

1. **CharitySuite and ChurchSuite share one API.** The spec documents both: the account object has a type of `churchsuite` or `charitysuite`, and the contact `login` field is described as "My ChurchSuite/CharitySuite login information". CharitySuite tenants use `login.charitysuite.com` for tokens and `api.charitysuite.com` for calls, and a token from one domain does not work on the other. So one connector with a per-tenant base URL covers both products. We should still test against a real CharitySuite account (Kidz Klub) because module availability can differ by subscription.
2. **Authentication is OAuth 2.0 client credentials** against a dedicated "API-enabled user" created in the customer's account. Access is the intersection of the token's scopes and that user's own permissions. This suits a SaaS: each customer creates a least-privilege API user and pastes the identifier and secret into our onboarding wizard.
3. **There are no webhooks and no "modified since" filter.** Lists can be sorted by `modified_at` but not filtered by it. Change detection must be scheduled reconciliation, optimised by sorting on `modified_at` descending and stopping at the last high-water mark.
4. **Rate limit is 120 requests per minute per account**, with 429 and `Retry-After`. Pages go up to 250 records. A 2,000-contact account is about 8 requests for contacts, so twice-daily full reconciliation is cheap.
5. **Tags and tag memberships are fully writable**, but tags can be *smart* (rule-based, `is_smart: true`). We can only manage membership of fixed tags.
6. **Contact email is writable. User (login) records are read-only.** The API lists and reads users, including `contact_id`, `user_type`, `email`, `mfa_enabled` and `ical_url`, but has no create or update endpoint for users.
7. **Each user record exposes a personal `ical_url`.** It is a private, unauthenticated subscription URL (the token is in the path). Contacts don't have one.
8. **SSO is per user, matched on email, and enabled by hand.** ChurchSuite's SSO applies to users (not contacts), matches on the user's email address, and is switched on per user or in bulk in the ChurchSuite UI. There is no API for it, and SSO users can't change their email address.

### Matrix

| Feature | Status | Evidence and notes |
|---|---|---|
| Authenticate (client credentials) | ✅ API | `POST https://login.{churchsuite,charitysuite}.com/oauth2/token`, Basic auth, `grant_type=client_credentials`, space-separated scopes. [auth](https://developer.churchsuite.com/auth) |
| Least-privilege scopes | ✅ API | `addressbook.read`, `addressbook.write`, `users.read`, `usergroups.read`, `account`, `calendar.read`, `rotas.read` and so on. Avoid `full_access`. [auth](https://developer.churchsuite.com/auth) |
| Permission validation / connection test | ✅ API | `GET /account/users/current` (scope `user`) plus a probe call for each required scope. |
| Retrieve contacts | ✅ API | `GET /addressbook/contacts` with `tag_ids[]`, `status`, `site_ids`, `q`, `order_by=modified_at:desc`, `per_page≤250`. |
| Retrieve users (admin logins) | ✅ API | `GET /account/users`, `GET /account/users/{id}`. Read-only. |
| Distinguish contacts, children and users | ✅ API | They are separate resources: `/addressbook/contacts`, `/children/...` (separate module and scope), `/account/users`. A user links to a contact through `contact_id`. My ChurchSuite access is `contact.login.enabled`. |
| Retrieve tags and categories | ✅ API | `GET /addressbook/tags`, `GET /addressbook/tag_categories`. |
| Create, update and delete tags | ✅ API | `POST /addressbook/tags`, `PUT` and `DELETE /addressbook/tags/{id}`. Tag categories are read-only. |
| Read tag memberships | ✅ API | `GET /addressbook/tag_resources?tag_ids[]=…` |
| Add and remove tag memberships | ⚠️ Restricted | `POST` and `DELETE /addressbook/tag_resources`. Only on fixed tags. Smart tag membership is computed by ChurchSuite. |
| Update contact attributes | ✅ API | `PUT /addressbook/contacts/{id}` accepts names, email, mobile, telephone, address, custom fields, communication, login, privacy and sites. |
| Update contact email | ✅ API | `email` is in `ContactEdit`. There is a single primary email per contact, so "preserve the original address" needs a custom field. Whether changing it affects mailing consent: **❓ Not verified**. |
| Update user (login) email | ❌ Not supported | There is no write endpoint for users. SSO users also cannot change their email ([Entra SSO](https://support.churchsuite.com/article/641-integrating-with-azure-active-directory)). |
| Retrieve profile photographs | ✅ API | `image` object on contact and user (thumb, sm, md, lg URLs plus upload timestamp). The upload timestamp gives cheap change detection. |
| Write profile photographs back | ❌ Not supported | `image` is not in `ContactEdit`. Photo sync is one-way only, source to cloud. |
| Retrieve calendar information | ✅ API | Calendar module (`calendar.read`). The per-user `ical_url` is on the user object. |
| Personal iCal feed | ⚠️ Restricted | `ical_url` exists only for **users**, not plain contacts. It is a secret URL, so we must store it encrypted. What it contains (rota commitments, personal assignments, ordinary events): **❓ Not verified**. Fetch a sample feed for a Kidz Klub test user. |
| Multiple sites | ✅ API | `GET /account/sites`, and `site_ids` filters on lists. |
| Change detection | 🔁 Alternative | No webhooks and no `modified_since` filter. Use scheduled reconciliation with `modified_at` ordering. |
| Rate limits | ✅ API | 120 per minute per account, 429 with `Retry-After`. Shared with every other integration the customer runs. |
| OIDC portal login | ✅ API | Discovery at `login.{churchsuite,charitysuite}.com/.well-known/openid-configuration`. Scopes `openid profile email resource_id`. Works for users, contacts and children, so the portal must only allow **users** with a mapped portal role. |
| SSO (Entra or Google) for ChurchSuite users | 👤 Admin | Integration is enabled by ChurchSuite support, then configured in Account → Integrations. Turned on per user or in bulk in the UI. Matching is on email. When SSO is on, the ChurchSuite password and MFA are bypassed. [SAML2](https://support.churchsuite.com/article/708-integrating-with-saml2-sso) |
| Enable SSO programmatically | ❌ Not supported | No API. The portal can compute SSO readiness and tell the administrator what to switch on. |

## 2. Microsoft 365

| Feature | Status | Evidence and notes |
|---|---|---|
| App-only access to customer tenants | ✅ API | Multi-tenant Entra app registration with admin consent per customer and certificate credentials. |
| Create, update, disable and enable users | ✅ API | Graph `POST /users`, `PATCH /users/{id}` (`accountEnabled`). |
| Match existing users on an immutable ID | ✅ API | Graph object `id` (immutable). Match on `userPrincipalName`, `mail` and `proxyAddresses` (readable through `$filter=proxyAddresses/any(...)`). |
| Licence SKUs and consumption | ✅ API | `GET /subscribedSkus`. |
| Assign and remove licences | ✅ API | `POST /users/{id}/assignLicense`. Group-based licensing is an alternative and needs Entra ID P1 in the tenant. User must have `usageLocation` set. |
| Profile photo | ✅ API | `PUT /users/{id}/photo/$value`. |
| Security groups and Microsoft 365 groups | ✅ API | Graph groups and members. Dynamic groups are read-only for membership, so we must detect `groupTypes` containing `DynamicMembership`. |
| Distribution lists and mail-enabled security groups | 🔁 Alternative | Graph can't change these. Needs Exchange Online PowerShell (`Add-DistributionGroupMember`). The [Exchange Admin API](https://learn.microsoft.com/en-us/exchange/reference/admin-api-endpoints-mailbox) (preview) only *reads* DL membership ([overview](https://office365itpros.com/2025/11/18/exchange-admin-api-preview/)). |
| Primary SMTP and proxy addresses (aliases) | 🔁 Alternative | Graph `proxyAddresses` is read-only. The Exchange Admin REST API is preview-only and its `Set-Mailbox` supports only `GrantSendOnBehalfTo` ([ref](https://learn.microsoft.com/en-us/exchange/reference/admin-api-endpoints-mailbox)). Use Exchange Online PowerShell v3 with app-only certificate auth (`Set-Mailbox -EmailAddresses @{add=…}`). |
| Mailbox status | ⚠️ Restricted | Mailbox is created automatically once an Exchange licence is assigned. Status via `GET /users/{id}/mailboxSettings` or EXO `Get-Mailbox`. |
| Shared mailboxes | 🔁 Alternative | Exchange Online PowerShell only. Out of MVP. |
| OneDrive pre-provisioning | 🔁 Alternative | No Graph method. [Request-SPOPersonalSite](https://learn.microsoft.com/en-us/sharepoint/pre-provision-accounts) (SharePoint admin, user must be licensed and allowed to sign in, can take hours or days). Cross-platform option: PnP PowerShell `Request-PnPPersonalSite` with app-only certificate auth. PnP is community-maintained, so flag the risk. OneDrive also self-provisions on first sign-in, which is a fine fallback. |
| Revoke sessions | ✅ API | `POST /users/{id}/revokeSignInSessions` ([ref](https://learn.microsoft.com/graph/api/user-revokesigninsessions)). |
| Authentication methods (MFA) | ✅ API | [Authentication methods API](https://learn.microsoft.com/graph/api/resources/authenticationmethods-overview): list methods, delete phone, authenticator and other methods ("require re-register"), create and delete Temporary Access Pass. Needs `UserAuthenticationMethod.ReadWrite.All`. High-risk: step-up auth and full audit in our portal. |
| Password reset | ⚠️ Restricted | App-only password reset is limited. Prefer TAP plus self-service password reset, or `passwordProfile` with `forceChangePasswordNextSignIn` on newly created users only. **❓ Verify** the current app-only rules. |
| Subscribe user's Outlook to an iCal URL | ❌ Not supported | Graph has no internet-calendar subscription API. There is an [open feature request](https://techcommunity.microsoft.com/idea/microsoft365developerplatform/subscribe-to-calendar-from-the-web-through-microsoft-graph-api/4254947), and the old EWS route is being retired. |
| Import iCal events into Outlook | 🔁 Alternative | Fetch the feed, then create, update and delete events in a dedicated calendar through Graph (`Calendars.ReadWrite`), keyed by iCal `UID` and `RECURRENCE-ID`. |

## 3. Google Workspace

| Feature | Status | Evidence and notes |
|---|---|---|
| Access to customer domains | ✅ API | Service account with domain-wide delegation, authorised by the customer in the Admin console, impersonating a dedicated admin that holds a **custom admin role** (not Super Admin). |
| Users: create, update, suspend, restore | ✅ API | Directory API `users.insert`, `users.update` (`suspended`). Immutable `id`. |
| Aliases | ✅ API | `users.aliases.insert` and `delete`. |
| Photos | ✅ API | `users.photos.update`. |
| Groups and members | ✅ API | Directory API groups and members. Groups Settings API for group settings. |
| Organisational units | ✅ API | `orgunits` and the `orgUnitPath` on the user. |
| Licences | ⚠️ Restricted | [Enterprise License Manager API](https://developers.google.com/workspace/admin/licensing/v1/how-tos/products?hl=en) assigns per user for Workspace SKUs. Nonprofit editions reuse the standard SKU IDs (for example `Google-Apps-For-Nonprofits`). Many tenants auto-assign licences, so this must be configurable per tenant. **❓ Verify** against the Kidz Klub edition. |
| Sign out user | ✅ API | `users.signOut` ([announcement](https://workspaceupdates.googleblog.com/2020/08/new-api-sign-out-2-step-verification-google.html)). |
| 2-Step Verification admin | ⚠️ Restricted | [`twoStepVerification.turnOff`](https://developers.google.com/workspace/admin/directory/reference/rest/v1/twoStepVerification/turnOff) and backup `verificationCodes` generate and invalidate. You can't remove individual factors. High-risk action. |
| Password set | ✅ API | `users.update` with `password` and `changePasswordAtNextLogin`. |
| Subscribe a user to an iCal URL | ❌ Not supported | `calendarList.insert` only accepts Google calendar IDs, not external URLs. |
| Import iCal events | 🔁 Alternative | Calendar API `events.import` and `events.update` into a dedicated secondary calendar, impersonating the user (needs DWD calendar scope), keyed by `iCalUID`. |

## 4. Consequences for the design

- **One source connector**, with per-tenant base URLs for ChurchSuite or CharitySuite.
- **Reconciliation, not events.** The source has no webhooks, so the desired-state engine is the core, not an add-on.
- **A PowerShell worker is unavoidable** for Exchange aliases and distribution lists (and OneDrive pre-provisioning). It runs as a separate container (`pwsh` with ExchangeOnlineManagement and PnP.PowerShell) driven by the same queue, with certificate app-only auth.
- **Calendar sync means importing events**, not subscribing, on both clouds. It is real work, so it stays out of the MVP.
- **Photo sync is one-way**, from source to cloud.
- **The source email can only be written on contacts**, not users. Writing a new cloud address into the contact `email` is possible but replaces the personal address. The policy must default to *store in a custom field* and only overwrite when the administrator chooses to.
- **SSO can't be automated.** We provide a readiness report: the ChurchSuite user's email equals the cloud UPN or primary SMTP. Administrators enable SSO in ChurchSuite themselves.

## 5. To verify against live tenants (needs Archie)

1. A CharitySuite API user for Kidz Klub. Confirm the modules and scopes are available, including `users.read`, and whether Children is enabled.
2. A sample user `ical_url`: what's in it (rotas, events), how often it updates, and what time zone data it carries.
3. Whether changing contact `email` changes communication consent or My CharitySuite login.
4. Microsoft tenant: Entra ID P1 or not (group-based licensing), and which SKUs are available.
5. Google edition and whether licences are auto-assigned.
