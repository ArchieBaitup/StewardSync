#!/bin/sh
# Creates ./secrets with fresh random values and empty placeholders, and
# prints the .env lines to copy. Safe to re-run: existing files are kept.
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p secrets
chmod 700 secrets
new() { [ -s "secrets/$1" ] || { sh -c "$2" > "secrets/$1"; echo "created secrets/$1"; }; }
touch_empty() { [ -e "secrets/$1" ] || { : > "secrets/$1"; echo "created empty secrets/$1 (fill in if you use it)"; }; }
new master_key "openssl rand -base64 32"
new owner_db_password "openssl rand -base64 32 | tr -d '/+=' | head -c 40"
touch_empty google_service_account.json
touch_empty m365_app_cert.pfx
touch_empty m365_app_cert_password
# Containers run as non-root users and read these through bind mounts. The
# directory stays 700, so other host users still can't reach the files.
chmod 644 secrets/*
echo
echo "Add to .env (if not already set):"
echo "OWNER_DB_PASSWORD=$(cat secrets/owner_db_password)"
[ -f .env ] && grep -q '^APP_DB_PASSWORD=.' .env || echo "APP_DB_PASSWORD=$(openssl rand -base64 32 | tr -d '/+=' | head -c 40)"
[ -f .env ] && grep -q '^SESSION_SECRET=.' .env || echo "SESSION_SECRET=$(openssl rand -base64 48)"
echo
echo "Back up secrets/master_key somewhere safe and offline. Without it, stored"
echo "integration credentials cannot be decrypted, even from a database backup."
