# Retention policy

> Draft for professional review. The defaults below are applied automatically by the worker's hourly housekeeping (`applyRetention` in `packages/runtime/src/scheduler.ts`). Each organisation can change the two configurable periods under **Settings → Data**.

| Data | Kept for | Configurable | How it's removed |
|---|---|---|---|
| Cached source record no longer present in the source | 30 days after it disappears | No | Deleted. A person left with no source record and no cloud account is deleted too. |
| Cloud account record no longer present in the tenant | 30 days after it disappears | No | Deleted from the cache (the tenant isn't touched) |
| Sync runs and their per-person change items | **365 days** | Yes, 30 to 3,650 days | Deleted. Runs still waiting for approval are kept. |
| Decided approvals | Same as sync runs | Yes (follows runs) | Deleted |
| One-time handover passwords and TAPs | Until revealed, or 7 days | No | The secret is wiped. The metadata row goes with sync-run retention. |
| Audit log | **2,190 days (6 years)** | Yes, 90 to 3,650 days | Deleted by a dedicated database function, which records a purge event. Events younger than 90 days can't be purged. |
| Portal sessions | Until expiry (12 hours by default) or sign-out | Platform setting | Deleted |
| Encrypted database backups | 30 days | `BACKUP_RETENTION_DAYS` | Deleted from the server by the backup job. Off-site copies follow the off-site bucket's lifecycle rule, which should be set to the same period. |
| Everything for an organisation that leaves | Deleted on request after the organisation is suspended | — | `delete-organisation` operator command (see [deployment.md](../deployment.md)). Backups that contain it age out within the backup retention period. |

Why these defaults:
- **Six years for the audit log** follows the common UK limitation period for claims, which matters when an account change is disputed.
- **One year for sync history** covers an annual review of who had access, without keeping change details about people indefinitely.

Customers should record their chosen periods in their own retention schedule.

## What StewardSync never deletes

StewardSync never deletes accounts, mailboxes or files in Microsoft 365 or Google Workspace. Offboarding disables the account and keeps its data. Deleting is the customer's decision, made in their own admin centre.
