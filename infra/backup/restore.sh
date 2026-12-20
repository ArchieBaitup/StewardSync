#!/bin/sh
# Restore a backup into an EMPTY database. Run on a trusted machine that has
# the age private key, never on the production server unless you must.
#   restore.sh <file.dump.age> <age-identity-file>
# Env: PGHOST PGUSER PGDATABASE. Connect as stewardsync_owner; the target
# database must exist, be empty, and have the stewardsync_app role created.
set -eu
[ $# -eq 2 ] || { echo "usage: restore.sh <file.dump.age> <identity-file>" >&2; exit 2; }
age -d -i "$2" "$1" | pg_restore --exit-on-error -d "$PGDATABASE"
echo "Restored $1 into $PGDATABASE. Roles must exist first: on a new server start postgres once so infra/postgres/init creates stewardsync_app."
