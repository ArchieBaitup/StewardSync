# Deployment (Docker Compose)

This covers the Phase 3 foundation (Postgres, Redis, migrations, API). The web portal, workers and HTTPS proxy will be added as they're built.

## First run

```sh
cp .env.example .env              # then set strong passwords
docker compose up -d --build
curl http://127.0.0.1:3001/api/health/ready
```

On first start, Postgres runs `infra/postgres/init/01-roles.sh`, which creates the non-owner `stewardsync_app` role. The `migrate` service applies migrations as the owner. Then the API starts as `stewardsync_app`, so Row-Level Security always applies.

Note: the init script runs only when the `pgdata` volume is new. Changing `APP_DB_PASSWORD` later needs `ALTER ROLE stewardsync_app PASSWORD ...`.

## Portal sign-in

Sign-in is through OIDC only (see `.env.example` for setting up Microsoft and Google). Access is **invite-only**. To create an organisation and invite its first administrator:

```sh
docker compose run --rm -e MIGRATION_DATABASE_URL=postgresql://stewardsync_owner:$OWNER_DB_PASSWORD@postgres:5432/stewardsync \
  api node dist/cli/create-organisation.js --name "Kidz Klub Brighton and Hove" --slug kidz-klub \
  --admin-email admin@example.org --idp entra
```

The invite lasts 7 days. With Microsoft, the invite email must match the person's sign-in name (UPN). With Google, it must match their verified email.

## Updates

```sh
git pull && docker compose up -d --build   # migrate runs before api starts
```

## Backups

Backup, restore, HTTPS (Caddy) and off-site encrypted backups are tracked in ROADMAP.md. They come with the first hosted deployment.
