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

## Provisioning: Microsoft 365 app
1. Create a second multi-tenant app registration, "StewardSync", so that sign-in and provisioning stay separate.
2. Add a redirect URI of type **Web**: `https://<SITE_ADDRESS>/api/integrations/m365/callback` (used by admin consent).
3. Add **application** permissions:
   - Microsoft Graph: the permissions listed in [microsoft-365.md](microsoft-365.md)
   - Office 365 Exchange Online: `Exchange.ManageAsApp`
   - SharePoint: `Sites.FullControl.All` (OneDrive pre-provisioning only)
4. Create a client secret and set `M365_APP_CLIENT_ID` and `M365_APP_CLIENT_SECRET`.
5. For the PowerShell worker, create a certificate, upload its public part (`.cer`) to the app, and put the PFX in `secrets/m365_app_cert.pfx` with its password in `secrets/m365_app_cert_password`:
   ```sh
   openssl req -x509 -newkey rsa:3072 -sha256 -days 730 -nodes -subj "/CN=StewardSync" -keyout key.pem -out cert.pem
   openssl pkcs12 -export -inkey key.pem -in cert.pem -out secrets/m365_app_cert.pfx   # prompts for a password
   openssl x509 -in cert.pem -outform der -out stewardsync.cer && rm key.pem
   ```
   Set a reminder to rotate it before it expires (730 days).

## Provisioning: Google service account
1. In Google Cloud, create a project, enable the **Admin SDK API** and the **Enterprise License Manager API**, and create a service account. You don't need to grant it roles in the project.
2. Create a JSON key and save it as `secrets/google_service_account.json`. Note the service account's numeric **client ID**: customers enter it in their domain-wide delegation settings.
3. Treat the key as highly sensitive: it can act in every customer domain that authorised it. If your Google Cloud organisation allows it, set a key expiry, and rotate the key yearly.
