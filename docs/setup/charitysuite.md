# Connect CharitySuite or ChurchSuite

CharitySuite and ChurchSuite share one API (`api.charitysuite.com` / `api.churchsuite.com`), authenticated with OAuth 2.0 client credentials tied to an **API-enabled user** in your account ([developer.churchsuite.com/auth](https://developer.churchsuite.com/auth)). What StewardSync can do is limited both by that user's own permissions and by the scopes.

## In CharitySuite or ChurchSuite *(verify)*
1. Create a dedicated user, for example "StewardSync integration". Don't use a person's own login.
2. Give it the least access it needs:
   - Address Book: read. Add write only if you want the D5 email write-back or tag write-back.
   - Account users: read.
   - **Don't** give it the Children module.
3. Enable API access for that user and create a client. Copy the **client identifier** and **client secret**. You only see the secret once.

StewardSync asks for these scopes: `account`, `addressbook.read` and `users.read`, plus `addressbook.write` only if write-back is on.

## In StewardSync
1. Go to **Integrations → Source system**.
2. Choose CharitySuite or ChurchSuite and paste the client identifier and secret.
3. Leave **write access** off unless you've decided to use write-back.
4. Click **Test connection**. It checks the token, reads the account name and checks each scope.

The secret is encrypted straight away and is never shown again. To rotate it, create a new secret in CharitySuite, paste it here, then delete the old one.

## Good to know
- There are no webhooks, so StewardSync re-reads on a schedule. It stays under the 120 requests a minute limit.
- **Smart tags can't be written.** StewardSync refuses write mappings to them.
- **SSO for ChurchSuite logins can't be switched on through the API.** The **SSO readiness** report lists who's ready, so an admin can turn it on for each person.
