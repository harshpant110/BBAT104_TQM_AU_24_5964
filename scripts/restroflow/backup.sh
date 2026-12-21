#!/usr/bin/env bash
# RestroFlow: back up the database and all uploaded files (public images and
# private uploads such as waste photos) from a running Docker Compose install.
#
#   scripts/restroflow/backup.sh [backup-root]      # default ./backups
#
# Writes <backup-root>/restroflow-<UTC time>/ with db.dump (pg_dump custom
# format), uploads.tar.gz, SHA256SUMS and MANIFEST.txt; the folder is mode 700.
# Deliberately NOT included: .env and the `state` volume (JWT secret, setup
# token). Keep .env in a password manager or other secret store. A restore
# needs the same INTEGRATION_SECRET_KEY (or JWT_SECRET if that is unset) for
# saved payment/integration credentials to stay readable.
# Backups older than KEEP_DAYS (default 14) under <backup-root> are deleted.
# Run daily from cron, e.g.  15 3 * * *  cd /opt/restroflow && scripts/restroflow/backup.sh /var/backups/restroflow
# and copy <backup-root> to a second machine or offline disk.
set -euo pipefail

COMPOSE=${COMPOSE:-docker compose}
root=${1:-backups}
keep_days=${KEEP_DAYS:-14}
stamp=$(date -u +%Y%m%dT%H%M%SZ)
dir="$root/restroflow-$stamp"

umask 077
mkdir -p "$dir"
trap 'echo "Backup FAILED; removing the incomplete $dir" >&2; rm -rf "$dir"' ERR

$COMPOSE exec -T postgres pg_dump -U nodedr -d nodedr_restaurant --format=custom >"$dir/db.dump"
$COMPOSE exec -T backend tar -czf - -C /data uploads >"$dir/uploads.tar.gz"

# Both files must be readable before the backup counts.
$COMPOSE exec -T postgres pg_restore --list <"$dir/db.dump" >/dev/null
files=$(tar -tzf "$dir/uploads.tar.gz" | grep -vc '/$' || true)

(cd "$dir" && sha256sum db.dump uploads.tar.gz >SHA256SUMS)
{
  echo "created_utc=$stamp"
  echo "commit=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
  echo "db_dump_bytes=$(wc -c <"$dir/db.dump")"
  echo "upload_files=$files"
} >"$dir/MANIFEST.txt"
trap - ERR

find "$root" -mindepth 1 -maxdepth 1 -type d -name 'restroflow-*' -mtime +"$keep_days" -exec rm -rf {} +
echo "Backup written to $dir ($files uploaded files)."
