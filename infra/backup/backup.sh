#!/bin/sh
# Encrypted Postgres backups.
#   backup.sh once   take one backup now
#   backup.sh loop   take one at BACKUP_HOUR (UTC) every day
# Env: PGHOST PGUSER PGDATABASE PGPASSWORD_FILE BACKUP_AGE_RECIPIENT
#      BACKUP_RETENTION_DAYS (default 30) BACKUP_HOUR (default 2)
# Backups are encrypted to an age public key; the private key never lives on
# this server. Only the encrypted file is written to disk.
set -eu
: "${BACKUP_AGE_RECIPIENT:?set BACKUP_AGE_RECIPIENT to an age public key}"
DIR="${BACKUP_TARGET:-/backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-30}"
HOUR="${BACKUP_HOUR:-2}"
if [ -n "${PGPASSWORD_FILE:-}" ]; then PGPASSWORD="$(cat "$PGPASSWORD_FILE")"; export PGPASSWORD; fi

once() {
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  tmp="$DIR/.stewardsync-$ts.dump.age.partial"
  out="$DIR/stewardsync-$ts.dump.age"
  # pipefail is not POSIX; check pg_dump's status through a marker file.
  rm -f "$DIR/.dump-failed"
  { pg_dump --format=custom || touch "$DIR/.dump-failed"; } | age -r "$BACKUP_AGE_RECIPIENT" -o "$tmp"
  if [ -e "$DIR/.dump-failed" ]; then rm -f "$tmp" "$DIR/.dump-failed"; echo "{\"event\":\"backup.failed\",\"at\":\"$ts\"}"; return 1; fi
  mv "$tmp" "$out"
  find "$DIR" -name 'stewardsync-*.dump.age' -mtime +"$RETENTION" -delete
  echo "{\"event\":\"backup.completed\",\"file\":\"$(basename "$out")\",\"bytes\":$(wc -c < "$out")}"
}

case "${1:-once}" in
  once) once ;;
  loop)
    while true; do
      now=$(date -u +%s)
      next=$(date -u -d "today ${HOUR}:00" +%s)
      [ "$next" -le "$now" ] && next=$(date -u -d "tomorrow ${HOUR}:00" +%s)
      sleep $((next - now))
      once || true
    done ;;
  *) echo "usage: backup.sh once|loop" >&2; exit 2 ;;
esac
