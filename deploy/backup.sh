#!/bin/bash
# Keeps a daily copy of the database in /backups and proves that each copy can be restored.
#   backup.sh                 runs for ever, one copy a day
#   backup.sh once            makes one copy now
#   backup.sh restore FILE    puts a copy back; the database it replaces is kept under another name
set -uo pipefail
umask 077
export PGOPTIONS="--client-min-messages=warning"
FOLDER=${BACKUP_FOLDER:-/backups}
CHECK=${PGDATABASE}_backup_check
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

ask() { psql --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 "$@"; }

# One line per table: its name, the number of rows and a sum over everything in them.
cat > "$WORK/contents.sql" <<'SQL'
SELECT table_name, query_to_xml(format('SELECT count(*) AS n, sum(hashtextextended(t::text, 0)) AS s FROM %I t', table_name), true, true, '')
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name;
SQL

copy() {
    local file; file="$FOLDER/$PGDATABASE-$(date +%Y%m%d-%H%M%S).dump"
    # The copy and the list of contents come from the same moment, while the restaurant keeps working.
    COPY="$file.unfinished" ask --output "$WORK/before" <<SQL || return 1
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
\! pg_dump --snapshot="\$SNAPSHOT" --format=custom --file="\$COPY"
\i $WORK/contents.sql
COMMIT;
SQL
    dropdb --if-exists "$CHECK" && createdb "$CHECK" \
        && pg_restore --exit-on-error --no-owner --dbname "$CHECK" "$file.unfinished" \
        && ask --dbname "$CHECK" --file "$WORK/contents.sql" --output "$WORK/after" \
        && [ -s "$WORK/before" ] && diff "$WORK/before" "$WORK/after" > /dev/null || return 1
    mv "$file.unfinished" "$file"
    find "$FOLDER" -name "$PGDATABASE-*.dump" -mtime "+${BACKUP_KEEP_DAYS:-30}" -delete
    echo "$(date) $file was made, restored and compared."
}

once() {
    local good=true
    copy || good=false
    dropdb --if-exists "$CHECK"
    rm -f "$FOLDER/$PGDATABASE"-*.unfinished
    [ $good = true ] || echo "$(date) THE BACKUP FAILED. The older copies are kept." >&2
    ask --command "INSERT INTO restaurant_backup (at, is_good, note) VALUES (now(), $good, '')" && [ $good = true ]
}

case ${1:-} in
    once) once ;;
    restore)
        [ -f "$FOLDER/${2:-}" ] || { echo "There is no such file. The copies are:"; ls "$FOLDER"; exit 1; }
        old="${PGDATABASE}_before_$(date +%Y%m%d_%H%M%S)"
        dropdb --if-exists "${PGDATABASE}_restored" && createdb "${PGDATABASE}_restored" \
            && pg_restore --exit-on-error --no-owner --dbname "${PGDATABASE}_restored" "$FOLDER/$2" \
            && ask --dbname postgres --command "ALTER DATABASE \"$PGDATABASE\" RENAME TO \"$old\"" \
            && ask --dbname postgres --command "ALTER DATABASE \"${PGDATABASE}_restored\" RENAME TO \"$PGDATABASE\"" \
            && echo "Done. The database from before is kept as $old." ;;
    *)
        while true; do
            [ "$(ask --command "SELECT count(*) FROM restaurant_backup WHERE is_good AND at > now() - interval '24 hours'")" = 0 ] && once
            sleep 3600 &
            wait $!
        done ;;
esac
