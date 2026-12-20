# Platform apps (operator, one-time)

StewardSync needs four things from Microsoft and Google: two for portal sign-in and two for provisioning. Put the values in `.env` and `./secrets` (see [deployment.md](../deployment.md)).

## Portal sign-in: Microsoft
1. In **Entra admin center → App registrations → New registration**, name it "StewardSync sign-in". For supported account types, choose **Accounts in any organizational directory** (multi-tenant).
2. Add a redirect URI of type **Web**: `https://<SITE_ADDRESS>/api/auth/entra/callback`
3. Under **Certificates & secrets**, create a client secret. Set `OIDC_ENTRA_CLIENT_ID` and `OIDC_ENTRA_CLIENT_SECRET`.
4. API permissions: the delegated `openid`, `profile` and `email` permissions are enough.

## Portal sign-in: Google
1. In **Google Cloud console → APIs & Services → Credentials → Create OAuth client ID**, choose **Web application**.
2. Add the authorised redirect URI `https://<SITE_ADDRESS>/api/auth/google/callback`.
3. Configure the consent screen (External, scopes `openid`, `email` and `profile`). Set `OIDC_GOOGLE_CLIENT_ID` and `OIDC_GOOGLE_CLIENT_SECRET`.

## Provisioning: Microsoft 365 app (public, multi-tenant)

This is the app every customer approves with one admin consent. "Public" means it is **multi-tenant** and, ideally, **publisher verified**. It doesn't need an AppSource or Marketplace listing.

### A. Register it (about 15 minutes)
1. Sign in to the **Microsoft Entra admin center** with a work account in *your* (Archie's) tenant, not a personal Microsoft account. You need Application Administrator or Cloud Application Administrator. Use a tenant that has your own domain verified (for example `stewardsync.co.uk`), because publisher verification can't use an `onmicrosoft.com` domain.
2. Go to **App registrations → New registration**:
   - Name: **StewardSync**. This is what customers see on the consent screen.
   - Supported account types: **Accounts in any organizational directory (multitenant)**.
   - Keep sign-in and provisioning as separate apps; don't reuse the "StewardSync sign-in" app.
3. Under **Authentication → Add a platform → Web**, add both redirect URIs:
   - `https://<SITE_ADDRESS>/api/connect/m365/signin` (confirms which tenant the admin belongs to)
   - `https://<SITE_ADDRESS>/api/connect/m365/callback` (the admin consent return)

   Leave implicit grant and the front-channel logout URL empty.
4. Under **API permissions**:
   - Microsoft Graph, **delegated**: `openid` and `profile`. These are only used to read the consenting admin's tenant id from a verified sign-in, because Microsoft says the `tenant` value on the consent redirect must not be trusted.
   - Microsoft Graph, **application**: the permissions listed in [microsoft-365.md](microsoft-365.md).
   - Office 365 Exchange Online, **application**: `Exchange.ManageAsApp`.
   - SharePoint, **application**: `Sites.FullControl.All`, but only if you'll offer OneDrive pre-provisioning. Admin consent with `/.default` grants every permission listed here, so each extra one is something every customer has to accept.
   - Don't click "Grant admin consent" for your own tenant unless you'll also use it as a test customer.
5. Under **Certificates & secrets**, create a client secret (24 months at most) and set `M365_APP_CLIENT_ID` and `M365_APP_CLIENT_SECRET`. Put a reminder in your calendar to rotate it.
6. For the PowerShell worker, create a certificate, upload its public part (`.cer`) to the app, and put the PFX in `secrets/m365_app_cert.pfx` with its password in `secrets/m365_app_cert_password`:
   ```sh
   openssl req -x509 -newkey rsa:3072 -sha256 -days 730 -nodes -subj "/CN=StewardSync" -keyout key.pem -out cert.pem
   openssl pkcs12 -export -inkey key.pem -in cert.pem -out secrets/m365_app_cert.pfx   # prompts for a password
   openssl x509 -in cert.pem -outform der -out stewardsync.cer && rm key.pem
   ```
   Set a reminder to rotate it before it expires (730 days).

### B. Make the consent screen trustworthy
7. **Branding & properties:** upload the StewardSync logo (export `docs/brand/mark.svg` as a square PNG; the page shows Microsoft's size limit), and fill in the home page, terms of service and privacy statement URLs. Customers' admins see these on the consent screen.
8. **Publisher domain:** set it to your verified custom domain.
9. **Publisher verification** (free, gives the blue "verified" badge):
   1. Join the **Microsoft AI Cloud Partner Program** (formerly MPN) in Partner Center and complete verification. You need the account's **Partner One ID** for the partner *global* account, not a location account.
   2. The email domain used in that verification must match the publisher domain from step 8 (or be a DNS-verified domain in the tenant).
   3. Link the partner account to the tenant where the app is registered.
   4. In the app's **Branding & properties**, choose **Add Partner One ID to verify publisher**, enter it and save. You need Application Administrator (or Cloud Application Administrator) in Entra and Partner Admin or Account Admin in Partner Center, and must sign in with MFA.

   Without verification, admin consent still works, but the screen says the publisher is unverified. Some tenants also block consent to unverified apps by policy.

### C. Onboard a customer with a link
10. In the **platform console**, choose **Microsoft link** next to the organisation (or the organisation's admin uses **Integrations → Microsoft 365 → Create link**). The link works once and expires after 7 days (14 from the console).
11. Send it to the customer's Microsoft 365 Global Administrator (or Privileged Role Administrator). They open it, see what they're approving, sign in with Microsoft, accept, and land on a "connected" page. They don't need a StewardSync account.
12. StewardSync checks that the tenant on the consent redirect matches the tenant the admin signed in to, and refuses a tenant that's already attached to another organisation. Every consent is audited with the admin's sign-in name.
13. Customers can remove access at any time by deleting the **StewardSync** enterprise application in their Entra admin center.

References: [Publisher verification](https://learn.microsoft.com/entra/identity-platform/publisher-verification-overview), [Mark an app as publisher verified](https://learn.microsoft.com/entra/identity-platform/mark-app-as-publisher-verified), [Admin consent on the Microsoft identity platform](https://learn.microsoft.com/entra/identity-platform/v2-admin-consent), [Configure the publisher domain](https://learn.microsoft.com/entra/identity-platform/howto-configure-publisher-domain).

## Provisioning: Google service account
1. In Google Cloud, create a project, enable the **Admin SDK API** and the **Enterprise License Manager API**, and create a service account. You don't need to grant it roles in the project.
2. Create a JSON key and save it as `secrets/google_service_account.json`. Note the service account's numeric **client ID**: customers enter it in their domain-wide delegation settings.
3. Treat the key as highly sensitive: it can act in every customer domain that authorised it. If your Google Cloud organisation allows it, set a key expiry, and rotate the key yearly.
