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

## Updates

```sh
git pull && docker compose up -d --build   # migrate runs before api starts
```

## Backups

Backup, restore, HTTPS (Caddy) and off-site encrypted backups are tracked in ROADMAP.md. They come with the first hosted deployment.
