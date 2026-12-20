# Roles and lawful basis

> Draft for professional review.

## Who is who

| Party | Role | Notes |
|---|---|---|
| **Customer organisation** (for example Kidz Klub Brighton and Hove) | **Controller** | Decides whose accounts exist, which tags lead to which access, and what is written back to its source system. |
| **StewardSync operator** (the business hosting StewardSync) | **Processor** for customer data | Acts only on the customer's documented instructions, which are the rules and settings the customer configures, plus the DPA. |
| StewardSync operator | **Controller** for its own data | Portal user accounts, billing contacts, support correspondence and platform logs. |
| Hosting, backup storage and (future) email delivery providers | **Sub-processors** | Listed in [subprocessors.md](subprocessors.md). |
| Microsoft, Google, ChurchSuite Ltd | **Not our sub-processors** | They are the customer's own processors under the customer's contracts with them. StewardSync connects to the customer's tenants with the customer's consent. |

## Lawful basis (for customers to confirm in their DPIA)

- **Volunteers and staff:** legitimate interests (Article 6(1)(f)) in giving people the IT accounts they need for their role and removing access when the role ends. Contract (6(1)(b)) may apply for employees. A legitimate interests assessment is part of the DPIA template.
- **Children:** StewardSync never reads children's records in this version. Any future child-account feature would need its own DPIA, safeguarding sign-off and a review of the Age Appropriate Design Code.
- **Special category data:** StewardSync doesn't process it on purpose. Source "tags" may reveal sensitive information (for example a tag named after a support group). Customers should only map tags that are needed for access decisions. StewardSync caches tag ids and names, not the reasons people were tagged.

## Data subject rights

StewardSync holds a minimal cache, and the source system stays the record of truth (see [data-inventory.md](data-inventory.md)).

- **Access:** the customer answers access requests. The portal's person page shows what StewardSync holds about one person: their cached source fields, linked cloud accounts and their most recent 50 changes. The Audit log page holds the actions admins took.
- **Erasure and objection:** remove or untag the person in the source system. At the next sync their access is disabled. Their cached record is deleted 30 days after it disappears from the source, and their change history follows the run retention period. Accounts in Microsoft 365 or Google are disabled, never deleted, by StewardSync. Deleting an account there is the customer's decision.
- **Rectification:** correct the data in the source system. Attributes the source owns flow through at the next sync.
