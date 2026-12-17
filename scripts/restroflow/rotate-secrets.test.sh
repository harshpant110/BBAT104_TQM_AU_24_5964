#!/usr/bin/env bash
# Test for rotate-secrets.sh against a throwaway copy of a migrated database.
#   ADMIN_URL=postgresql://nodedr:pw@localhost:5432 TEMPLATE_DB=rf_fresh scripts/restroflow/rotate-secrets.test.sh
set -euo pipefail
: "${ADMIN_URL:?postgres URL of a role that can create databases and roles}"
TEMPLATE_DB=${TEMPLATE_DB:-nodedr_test}
here=$(cd "$(dirname "$0")" && pwd)
db=rf_rotate_test; role=rf_rotate_user
psql "$ADMIN_URL/postgres" -qc "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db TEMPLATE $TEMPLATE_DB" \
  -c "DROP ROLE IF EXISTS $role" -c "CREATE ROLE $role LOGIN PASSWORD 'oldpw'" 2>/dev/null
work=$(mktemp -d); trap 'rm -rf "$work"; psql "$ADMIN_URL/postgres" -qc "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "DROP ROLE IF EXISTS $role" 2>/dev/null' EXIT
cd "$work"
printf 'POSTGRES_PASSWORD=oldpw\nJWT_SECRET=%s\nFRONTEND_ORIGIN=http://localhost:1995\n' "$(od -An -tx1 -N40 /dev/urandom | tr -d ' \n')" >.env
cp .env orig.env
export DB_ROLE=$role RESTART=true PSQL="psql $ADMIN_URL/$db -v ON_ERROR_STOP=1 -qtA"
host=${ADMIN_URL#*@}; host=${host%%:*}

out=$("$here/rotate-secrets.sh" all)
new_pw=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
for v in $(sed 's/^[^=]*=//' .env orig.env); do
  [ ${#v} -lt 30 ] || ! grep -qF "$v" <<<"$out" || { echo "FAIL: a secret was printed"; exit 1; }
done
PGPASSWORD=oldpw psql -h "$host" -U $role -d $db -c 'select 1' >/dev/null 2>&1 && { echo "FAIL: old password still works"; exit 1; }
PGPASSWORD=$new_pw psql -h "$host" -U $role -d $db -Atc 'select 1' >/dev/null || { echo "FAIL: new password rejected"; exit 1; }
[ "$(sed -n 's/^JWT_SECRET=//p' .env)" != "$(sed -n 's/^JWT_SECRET=//p' orig.env)" ] || { echo "FAIL: JWT_SECRET unchanged"; exit 1; }
[ -n "$(sed -n 's/^INTEGRATION_SECRET_KEY=//p' .env)" ] || { echo "FAIL: no INTEGRATION_SECRET_KEY"; exit 1; }
[ "$(stat -c %a .env)" = 600 ] || { echo "FAIL: .env not mode 600"; exit 1; }

# Sealed credentials + no dedicated key: JWT rotation must refuse and leave .env alone.
cp orig.env .env
psql "$ADMIN_URL/$db" -qc "INSERT INTO integration_connections(id,\"restaurantId\",provider,\"credentialsEnc\",\"updatedAt\") SELECT 'rot-test',id,'test','v1.a.b.c',now() FROM restaurants LIMIT 1"
if "$here/rotate-secrets.sh" jwt >/dev/null 2>&1; then echo "FAIL: rotated despite sealed credentials"; exit 1; fi
cmp -s .env orig.env || { echo "FAIL: .env changed after refusal"; exit 1; }
echo "rotate-secrets: all checks passed"
