# Deployment (Docker Compose, single server)

One Linux server with Docker runs everything. Only Caddy is exposed to the internet (ports 80 and 443). Caddy gets and renews the TLS certificate and serves the portal and API from **one origin**: `/api/*` goes to the API and everything else goes to the portal.

| Service | What it does | Exposed |
|---|---|---|
| caddy | HTTPS, routing, security headers | 80, 443 |
| web | Next.js portal (standalone build) | internal |
| api | NestJS API | internal |
| worker | Sync runs, actions, scheduler, housekeeping | none |
| pwsh-worker | Exchange aliases and distribution lists, OneDrive pre-provisioning (profile `exchange`) | none |
| postgres | Database (RLS enforced for the app role) | none |
| redis | Queues and locks (AOF persistence, `noeviction`) | none |
| migrate | Applies migrations, then exits | none |
| backup | Nightly encrypted `pg_dump` (profile `backup`) | none |

Minimum size for a first deployment is 2 vCPU, 4 GB RAM and 40 GB disk. The PowerShell worker uses most of the memory. Host it in the UK or EEA (see `docs/compliance/subprocessors.md`).

## First run

```sh
git clone <repo> stewardsync && cd stewardsync
./scripts/init-secrets.sh          # creates ./secrets and prints the generated values
cp .env.example .env               # paste the generated values, set SITE_ADDRESS
# Point DNS for SITE_ADDRESS at this server first, so Caddy can get a certificate.
docker compose up -d --build
curl https://$SITE_ADDRESS/api/health/ready
```

What happens on first start:
- Postgres runs `infra/postgres/init/01-roles.sh`, which creates the non-owner `stewardsync_app` role.
- `migrate` applies migrations as the owner.
- The API and worker then connect as `stewardsync_app`, so Row-Level Security always applies.

The init script runs only while the `pgdata` volume is new. If you change `APP_DB_PASSWORD` later, you also need to run `ALTER ROLE stewardsync_app PASSWORD ...`.

**Keep `secrets/master_key` safe and offline.** It encrypts every organisation's data key. Without it, stored integration credentials can't be decrypted, even from a backup.

### Optional services

```sh
docker compose --profile exchange --profile backup up -d --build
```

- `exchange` is needed for Exchange aliases, distribution lists and OneDrive pre-provisioning. Put the platform app's certificate (PFX) in `secrets/m365_app_cert.pfx` and its password in `secrets/m365_app_cert_password`. See `docs/setup/microsoft-365.md`.
- `backup` needs `BACKUP_AGE_RECIPIENT` (see below).

## Platform operator tasks

All of these use the owner connection:

```sh
set -a; . ./.env; set +a
OWNER="postgresql://stewardsync_owner:$OWNER_DB_PASSWORD@postgres:5432/stewardsync"

# Create an organisation and invite its first administrator (invite lasts 7 days)
docker compose exec -e MIGRATION_DATABASE_URL=$OWNER api \
  node dist/cli/create-organisation.js --name "Kidz Klub Brighton and Hove" --slug kidz-klub \
  --admin-email admin@example.org --idp entra

# Make yourself a platform owner. Sign in once first, through an invite to
# any organisation (for example, your own internal one).
docker compose exec -e MIGRATION_DATABASE_URL=$OWNER api \
  node dist/cli/platform-owner.js --email you@example.org --idp entra
```

With Microsoft, the invite email must match the person's sign-in name (UPN). With Google, it must match their verified email.

Platform owners see the platform console at `/platform`, which shows only health figures. To open an organisation's data, an organisation admin must grant time-limited, read-only support access under **Members and access**.

## Updates

```sh
git pull && docker compose up -d --build   # migrate runs before api and worker start
```

In-flight runs are safe across restarts:
- The worker requeues runs that were still queued.
- It marks runs stuck in `running` for more than 2 hours as failed. Every change is idempotent and recorded per item, so you can retry a failed run.

## Backups

Backups are `pg_dump` custom-format files encrypted with [age](https://age-encryption.org) to a **public** key. The private key never lives on the server.

```sh
age-keygen -o stewardsync-backup.key     # do this on a trusted machine, keep the key offline
# put the printed public key (age1...) in .env as BACKUP_AGE_RECIPIENT
docker compose --profile backup up -d --build backup
docker compose exec backup backup.sh once   # take one now to check
```

- Backups run nightly at `BACKUP_HOUR` (UTC). They're written to `BACKUP_DIR` (default `./backups`) and kept for `BACKUP_RETENTION_DAYS` (default 30).
- **Copy `BACKUP_DIR` off the server** (for example with rclone to UK-region object storage). A backup on the same disk isn't a backup.
- The backup includes the encrypted integration secrets. Restoring them also needs `secrets/master_key`, so store that key separately from the backups.

Restore on a trusted machine or a new server:

```sh
# new server: start postgres once so the init script creates the roles, then
createdb -O stewardsync_owner stewardsync     # only if the database doesn't exist
infra/backup/restore.sh stewardsync-<ts>.dump.age stewardsync-backup.key
```

This was tested end to end: backup, decrypt, restore, then a check that row counts, RLS flags and app-role grants match.

Test a restore at least every quarter and record it (`docs/compliance/security-overview.md`).

## Building behind a TLS-inspecting proxy

Every Dockerfile accepts an optional build secret `extra_ca`, a PEM bundle, which is used only during the build:

```yaml
# compose.override.yml
services:
  api: { build: { secrets: [extra_ca] } }
secrets:
  extra_ca: { file: /path/to/ca.pem }
```

## Logs and monitoring

- Every service logs structured JSON to stdout (`docker compose logs -f api worker`). Secrets, tokens and passwords are never logged.
- Health: `GET /api/health/live` and `GET /api/health/ready` (database and Redis).
- Rate limits: 600 requests a minute per IP, and 30 a minute on sign-in routes. Change them with `RATE_LIMIT_PER_MINUTE` and `RATE_LIMIT_AUTH_PER_MINUTE` (0 turns the general limit off).
- Sync health for each organisation is shown in the portal and on the platform console.
- **Alert emails aren't sent yet.** Settings stores the alert recipients, but email delivery needs a provider (see ROADMAP).
