#!/usr/bin/env bash
# RestroFlow: restore a backup made by backup.sh into this Docker Compose install.
# REPLACES the current database and uploaded files.
#
#   scripts/restroflow/restore.sh backups/restroflow-<time> --yes
#
# Steps: check the checksums, take a safety backup of the current state into
# backups/pre-restore/ (skip with NO_SAFETY_BACKUP=1 when the install is empty
# or broken), stop web+backend, recreate the database from db.dump, replace
# the uploads volume from uploads.tar.gz, start everything again (the backend
# applies any newer migrations on start).
set -euo pipefail

COMPOSE=${COMPOSE:-docker compose}
here=$(cd "$(dirname "$0")" && pwd)
src=${1:?usage: $0 <backup folder> --yes}
[ "${2:-}" = --yes ] || { echo "This replaces the current database and uploads. Re-run with --yes." >&2; exit 2; }
[ -f "$src/db.dump" ] && [ -f "$src/uploads.tar.gz" ] && [ -f "$src/SHA256SUMS" ] || { echo "$src is not a RestroFlow backup folder" >&2; exit 1; }

(cd "$src" && sha256sum --quiet -c SHA256SUMS) || { echo "Checksum mismatch: backup is damaged, nothing changed." >&2; exit 1; }
# Only entries under uploads/, never absolute paths or '..'.
if tar -tzf "$src/uploads.tar.gz" | grep -qvE '^uploads(/|$)' || tar -tzf "$src/uploads.tar.gz" | grep -qE '(^|/)\.\.(/|$)'; then
  echo "uploads.tar.gz contains paths outside uploads/, refusing." >&2
  exit 1
fi

if [ "${NO_SAFETY_BACKUP:-}" != 1 ]; then
  KEEP_DAYS=36500 "$here/backup.sh" "${SAFETY_ROOT:-backups/pre-restore}"
fi

$COMPOSE stop web backend
$COMPOSE exec -T postgres psql -U nodedr -d postgres -v ON_ERROR_STOP=1 -q \
  -c 'DROP DATABASE IF EXISTS nodedr_restaurant WITH (FORCE)' \
  -c 'CREATE DATABASE nodedr_restaurant OWNER nodedr'
$COMPOSE exec -T postgres pg_restore -U nodedr -d nodedr_restaurant --no-owner --exit-on-error <"$src/db.dump"
$COMPOSE run --rm --no-deps -T --entrypoint sh backend \
  -c 'mkdir -p /data/uploads && find /data/uploads -mindepth 1 -delete && tar -xzf - -C /data' <"$src/uploads.tar.gz"
$COMPOSE up -d
echo "Restored from $src. Sign in and check recent bills and images."
