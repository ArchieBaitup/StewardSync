# Incident and breach response

> Draft for professional review.

## 1. Detect and record (hour 0)
Open an incident record covering:
- the time it was found and who found it
- what is affected (which organisations, which systems)
- how it was found

Keep every note with a timestamp.

## 2. Contain (as fast as possible)

| Situation | Action |
|---|---|
| Wrong changes are being made to accounts | Suspend the organisation on the platform console. That stops its syncs and actions. Or stop the worker: `docker compose stop worker pwsh-worker`. |
| A portal account is compromised | Disable the portal user (`UPDATE portal_user SET disabled = true` as the owner) and delete their sessions. Ask the customer to revoke the user in their Microsoft or Google tenant. |
| The server or a secret is compromised | Rotate the Microsoft app secret and certificate, the Google service-account key and `SESSION_SECRET`. Ask customers to rotate their CharitySuite or ChurchSuite API secret. If the master key leaked, rotate it and re-wrap the data keys. |
| A customer wants to cut StewardSync off immediately | They can revoke admin consent for the StewardSync app in Entra, remove the domain-wide delegation client in Google, or disable the API user in CharitySuite or ChurchSuite. |

## 3. Assess (within 24 hours)
- What personal data was involved?
- How many people, and for which organisations?
- What is the likely risk to them?

Use the audit log, sync runs and container logs to establish this.

## 4. Notify
- **Customers (controllers):** without undue delay, and within **24 hours** of confirming that a breach affects their data (as committed in the DPA). Tell them what happened, what data is involved, what we've done, and who to contact.
- **The ICO:** the customer decides whether to report as controller, within 72 hours of becoming aware. The operator reports its own breaches as controller (portal user data) within 72 hours if there's a risk to people.

## 5. Recover and review
- Restore from backup if needed (see [deployment.md](../deployment.md)).
- Use sync-run retries to put accounts right.
- Within 2 weeks, write a short review: cause, impact, what will change. Share it with affected customers.
