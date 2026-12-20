# Sub-processor register

> To finalise before the first live customer. The hosting choice is still open (ROADMAP: "Hosting choice").

| Sub-processor | Purpose | Data | Location | Safeguard | Status |
|---|---|---|---|---|---|
| *UK VPS provider (to choose)* | Runs StewardSync: database, workers, portal | All customer data in [data-inventory.md](data-inventory.md) | UK | DPA with the provider | Pending |
| *Off-site backup storage (to choose)* | Encrypted database backups | Encrypted backup files only. The key isn't held by the provider. | UK | DPA with the provider; client-side encryption | Pending |
| *Email delivery provider (to choose)* | Alert emails to customer admins (not built yet) | Admin email addresses and alert text. No volunteer data in alerts. | UK/EEA preferred | DPA plus the UK IDTA, or an adequacy decision if outside the UK | Not in use |

**Not sub-processors:** Microsoft, Google and ChurchSuite Ltd process the data as the customer's own processors, under the customer's agreements with them. StewardSync connects to those services with credentials and consent the customer provides.

Customers get 30 days' notice of a new sub-processor and can object (see the DPA).
