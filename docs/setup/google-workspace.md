# Connect Google Workspace

StewardSync uses the operator's service account with **domain-wide delegation**. It acts as an admin account you choose, which should have a limited custom role.

## 1. Create a limited admin *(verify)*
1. In the **Admin console**, go to **Account → Admin roles → Create new role**, for example "StewardSync". Give it these Admin API privileges:
   - Users: read, create, update (including security settings, if you want the MFA helpdesk features)
   - Groups: all
   - Organisational units: read
   - Licence management, if you assign licences
2. Create a user such as `stewardsync-admin@yourdomain` and assign it that role.

## 2. Authorise the service account
1. Go to **Security → Access and data control → API controls → Manage domain-wide delegation → Add new**.
2. **Client ID:** the numeric client id shown in StewardSync under **Integrations → Google Workspace**.
3. **OAuth scopes** (comma-separated):
   ```
   https://www.googleapis.com/auth/admin.directory.user,https://www.googleapis.com/auth/admin.directory.group,https://www.googleapis.com/auth/admin.directory.group.member,https://www.googleapis.com/auth/admin.directory.orgunit.readonly,https://www.googleapis.com/auth/admin.directory.user.security,https://www.googleapis.com/auth/apps.licensing
   ```
   Add `https://www.googleapis.com/auth/calendar` only for calendar import, which is not in the MVP.

## 3. In StewardSync
1. Under **Integrations → Google Workspace**, enter your customer ID (Admin console → Account → Account settings), the admin email from step 1, and your primary domain.
2. Click **Test connection**.

**To disconnect:** remove the integration in StewardSync and delete the delegation entry in the Admin console.
