#!/usr/bin/env bash
# RestroFlow: rotate the deployment secrets kept in .env (Docker Compose install).
#
#   scripts/restroflow/rotate-secrets.sh db    # database password only
#   scripts/restroflow/rotate-secrets.sh jwt   # session signing key (signs every user out)
#   scripts/restroflow/rotate-secrets.sh all   # both (default)
#
# Run from the repository root, next to docker-compose.yml and .env.
# Never prints a secret. The previous .env is kept as .env.before-rotation-<time>
# (mode 600) so a failed rotation can be rolled back; delete it once the app works.
#
# Why a script: Postgres only reads POSTGRES_PASSWORD when the volume is first
# created, so editing .env alone locks the backend out. The role password is
# changed inside the database first, then .env, then the backend is recreated.
# JWT_SECRET also derives the key that encrypts saved gateway/integration
# credentials when INTEGRATION_SECRET_KEY is unset, so rotating it then would
# make those credentials unreadable. The script refuses in that case.
#
# PSQL, RESTART and DB_ROLE can be overridden (used by the automated test).
set -euo pipefail

ENV_FILE=${ENV_FILE:-.env}
DB_ROLE=${DB_ROLE:-nodedr}
PSQL=${PSQL:-docker compose exec -T postgres psql -U nodedr -d nodedr_restaurant -v ON_ERROR_STOP=1 -qtA}
RESTART=${RESTART:-docker compose up -d --force-recreate backend}
what=${1:-all}

case "$what" in db | jwt | all) ;; *) echo "usage: $0 [db|jwt|all]" >&2; exit 2 ;; esac
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE here. Run from the folder with docker-compose.yml." >&2; exit 1; }

rand() { od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n'; }
env_get() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1; }
env_set() {
  local tmp
  tmp=$(mktemp)
  grep -v "^$1=" "$ENV_FILE" >"$tmp" || true
  printf '%s=%s\n' "$1" "$2" >>"$tmp"
  cat "$tmp" >"$ENV_FILE"
  rm -f "$tmp"
}

backup="$ENV_FILE.before-rotation-$(date +%Y%m%d%H%M%S)"
abort() { cp "$backup" "$ENV_FILE"; rm -f "$backup"; exit 1; }
(umask 077 && cp "$ENV_FILE" "$backup")
chmod 600 "$ENV_FILE"

if [ "$what" = jwt ] || [ "$what" = all ]; then
  if [ -z "$(env_get INTEGRATION_SECRET_KEY)" ]; then
    sealed=$($PSQL <<'SQL'
SELECT (SELECT count(*) FROM integration_connections WHERE "credentialsEnc" IS NOT NULL)
     + (SELECT count(*) FROM payment_gateway_connections WHERE "testCredentialsEnc" IS NOT NULL OR "liveCredentialsEnc" IS NOT NULL)
     + (SELECT count(*) FROM nfc_tags WHERE "metaKeySealed" IS NOT NULL OR "fileKeySealed" IS NOT NULL);
SQL
)
    if [ "${sealed//[^0-9]/}" != 0 ]; then
      echo "Refusing to rotate JWT_SECRET: $sealed saved credential(s) are encrypted with a key derived from it" >&2
      echo "and INTEGRATION_SECRET_KEY is not set. Note the payment/integration settings, set INTEGRATION_SECRET_KEY," >&2
      echo "rotate, then enter those credentials again in Settings." >&2
      abort
    fi
    env_set INTEGRATION_SECRET_KEY "$(rand 32)"
    echo "INTEGRATION_SECRET_KEY set (new dedicated key; JWT_SECRET can now be rotated independently)."
  fi
  if [ -z "$(env_get VERIFACTU_KEY)" ]; then
    vf=$($PSQL -c 'SELECT count(*) FROM verifactu_settings WHERE "certEncrypted" IS NOT NULL')
    if [ "${vf//[^0-9]/}" != 0 ]; then
      echo "Refusing to rotate JWT_SECRET: a VERI*FACTU certificate is encrypted with it. Set VERIFACTU_KEY first." >&2
      abort
    fi
  fi
fi

if [ "$what" = db ] || [ "$what" = all ]; then
  new_pw=$(rand 32)
  # Hex only, so no quoting issues; sent on stdin so it never appears in a process list.
  printf "ALTER ROLE \"%s\" PASSWORD '%s';\n" "$DB_ROLE" "$new_pw" | $PSQL >/dev/null
  env_set POSTGRES_PASSWORD "$new_pw"
  echo "POSTGRES_PASSWORD rotated (database role and .env)."
fi

if [ "$what" = jwt ] || [ "$what" = all ]; then
  env_set JWT_SECRET "$(rand 48)"
  echo "JWT_SECRET rotated. Every staff member must sign in again; guest links issued before now stop working."
fi

$RESTART
echo "Done. Previous values are in $backup (mode 600): delete it once you have checked the app."
