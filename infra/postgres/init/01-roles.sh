#!/bin/sh
# Runs once, when the Postgres volume is first initialised.
# Creates the non-owner application role. Migrations run as the database
# owner (POSTGRES_USER); the app connects as stewardsync_app, which is not
# the table owner and has no BYPASSRLS, so Row-Level Security always applies.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stewardsync_app') THEN
    CREATE ROLE stewardsync_app LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
\$\$;
GRANT CONNECT ON DATABASE "$POSTGRES_DB" TO stewardsync_app;
GRANT USAGE ON SCHEMA public TO stewardsync_app;
SQL
