# Connect Microsoft 365

StewardSync uses the operator's multi-tenant app. You grant **admin consent** once; no secret is created in your tenant.

## 1. Grant consent (Global Administrator or Privileged Role Administrator)
1. Either open the **consent link** you were sent (no StewardSync account needed), or in StewardSync go to **Integrations → Microsoft 365 → Connect Microsoft 365**. If your Microsoft admin isn't a StewardSync user, use **Create link** there and send it to them.
2. Sign in as an admin of your tenant and review the permissions Microsoft lists:

| Permission | Why |
|---|---|
| `User.ReadWrite.All` | Create, update and disable accounts |
| `Group.ReadWrite.All`, `GroupMember.ReadWrite.All` | Manage group memberships |
| `Organization.Read.All` | Read tenant details, domains and licences |
| `LicenseAssignment.ReadWrite.All` | Assign and remove licences |
| `ProfilePhoto.ReadWrite.All` | Photo sync (if on) |
| `UserAuthenticationMethod.ReadWrite.All` | MFA helpdesk features (if on) |

3. Accept. StewardSync checks that consent came from the tenant you signed in to, then records your tenant id.
4. Click **Test connection**. It also records your tenant's `.onmicrosoft.com` domain, which Exchange tasks need.

## 2. Exchange aliases and distribution lists (optional)
Graph can't manage aliases or distribution lists, so StewardSync uses Exchange Online PowerShell with app-only authentication.
1. In the **Microsoft Entra admin center**, go to **Roles and administrators → Exchange Recipient Administrator → Add assignments**. Choose the **StewardSync** enterprise application. *(verify)*
2. The `Exchange.ManageAsApp` permission is part of the consent above.
3. In StewardSync, turn on **Exchange features** under Integrations.

## 3. OneDrive pre-provisioning (optional)
This needs the SharePoint application permission `Sites.FullControl.All`. Only consent to it if you want OneDrive created before a person first signs in. Otherwise, OneDrive is created automatically at first sign-in.

## 4. Before the first sync
- Under **Settings → Username policies**, set the domain and pattern (for example `{first}.{last}` at `kidzklub.org.uk`).
- If you use direct licence assignment, check that **Integrations → Licences** shows the SKUs you expect.
- Existing accounts are **never renamed**. Use the **Matching centre** to link existing people to their accounts before the first real run.

**To disconnect:** remove the integration in StewardSync, then delete the StewardSync enterprise application in Entra (this revokes consent).
