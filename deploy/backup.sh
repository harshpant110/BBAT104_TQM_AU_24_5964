#!/bin/bash
# Keeps copies of the database in /backups and proves that each copy can be restored.
#   backup.sh                 runs for ever: copies by the clock, and what the Owner asks for in the app
#   backup.sh once            makes one copy now
#   backup.sh restore FILE    puts a copy back; the database it replaces is kept under another name
set -uo pipefail
umask 077
export PGOPTIONS="--client-min-messages=warning" LC_ALL=C
FOLDER=${BACKUP_FOLDER:-/backups}
APP_USER=10001 # who the app runs as (Dockerfile): it lists the copies, hands them out and sends them away, but cannot change them
CHECK=${PGDATABASE}_backup_check
NEW=${PGDATABASE}_restored
WORK=$(mktemp -d)
trap 'rm -rf "${WORK:?}"' EXIT

ask() { psql --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 "$@"; }

# One line per table: its name, the number of rows and a sum over everything in them.
cat > "$WORK/contents.sql" <<'SQL'
SELECT table_name, query_to_xml(format('SELECT count(*) AS n, sum(hashtextextended(t::text, 0)) AS s FROM %I t', table_name), true, true, '')
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name;
SQL

copy() { # sets $file
    file="$PGDATABASE-$(date +%Y%m%d-%H%M%S).dump"
    # The copy and the list of contents come from the same moment, while the restaurant keeps working.
    COPY="$FOLDER/$file.unfinished" ask --output "$WORK/before" <<SQL || return 1
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
\! pg_dump --snapshot="\$SNAPSHOT" --format=custom --file="\$COPY"
\i $WORK/contents.sql
COMMIT;
SQL
    dropdb --if-exists "$CHECK" && createdb "$CHECK" \
        && pg_restore --exit-on-error --no-owner --dbname "$CHECK" "$FOLDER/$file.unfinished" \
        && ask --dbname "$CHECK" --file "$WORK/contents.sql" --output "$WORK/after" \
        && [ -s "$WORK/before" ] && diff "$WORK/before" "$WORK/after" > /dev/null || return 1
    chown "$APP_USER" "$FOLDER/$file.unfinished" 2> /dev/null # does nothing on a folder of Windows or macOS
    mv "$FOLDER/$file.unfinished" "$FOLDER/$file"
    local keep old; keep=$(ask --command "SELECT backup_keep FROM restaurant_restaurant")
    ls "$FOLDER" | grep "^$PGDATABASE-.*\.dump$" | sort --reverse | tail --lines "+$((${keep:-30} + 1))" \
        | while read -r old; do rm -f "${FOLDER:?}/${old:?}"; done
    echo "$(date) $file was made, restored and compared."
}

once() { # BY_HAND
    local good=true size=0
    copy || good=false
    dropdb --if-exists "$CHECK"
    rm -f "${FOLDER:?}/${PGDATABASE:?}"-*.unfinished
    if [ $good = true ]; then size=$(stat --format %s "$FOLDER/$file"); else echo "$(date) THE BACKUP FAILED. The older copies are kept." >&2; file=""; fi
    ask --command "INSERT INTO restaurant_backup (at, is_good, note, file, size, by_hand) VALUES (now(), $good, '', '$file', $size, ${1:-true})" && [ $good = true ]
}

restore() { # FILE, the id of who asked. Sets $problem when it did not work
    local old; old="${PGDATABASE}_before_$(date +%Y%m%d_%H%M%S)"
    # First into a spare database: a file that is broken changes nothing.
    problem="This file is damaged or not a copy of RestroFlow."
    dropdb --if-exists "$NEW" && createdb "$NEW" && pg_restore --exit-on-error --no-owner --dbname "$NEW" "$FOLDER/$1" || return 1
    local steps="SELECT app || '.' || name FROM django_migrations"
    ask --dbname "$NEW" --command "$steps" | sort > "$WORK/theirs" && ask --command "$steps" | sort > "$WORK/ours" && [ -s "$WORK/theirs" ] || return 1
    problem="This copy comes from a newer RestroFlow. Update this one first."
    [ -z "$(comm -23 "$WORK/theirs" "$WORK/ours")" ] || return 1
    problem="The copy is fine, but it could not take the place of the running data. Nothing was changed."
    # Everybody signs in again, nothing that was waiting in the copy starts by itself, and the log says what happened.
    ask --dbname "$NEW" --set file="$1" --set who="${2:-0}" --set made="$(stat --format %Y "$FOLDER/$1")" --set size="$(stat --format %s "$FOLDER/$1")" > /dev/null <<'SQL' || return 1
TRUNCATE django_session;
SELECT to_regclass('restaurant_backupjob') IS NOT NULL AS has_jobs \gset
\if :has_jobs
DELETE FROM restaurant_backupjob WHERE done_at IS NULL;
INSERT INTO restaurant_backup (at, is_good, note, file, size, by_hand)
SELECT to_timestamp(:made), true, '', :'file', :size, false WHERE NOT EXISTS (SELECT FROM restaurant_backup WHERE file = :'file');
\endif
INSERT INTO people_auditentry (at, actor_id, actor_name, actor_role, action, subject, reason, details, address)
SELECT now(), max(id), coalesce(max(full_name), 'On the server'), coalesce(max(role), ''), 'backup_restored', :'file', '', '{}', NULL FROM people_staff WHERE id = :who;
SQL
    ask --dbname postgres > /dev/null <<SQL || { ask --dbname postgres --command "ALTER DATABASE \"$PGDATABASE\" ALLOW_CONNECTIONS true"; return 1; }
ALTER DATABASE "$PGDATABASE" ALLOW_CONNECTIONS false;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$PGDATABASE';
BEGIN;
ALTER DATABASE "$PGDATABASE" RENAME TO "$old";
ALTER DATABASE "$NEW" RENAME TO "$PGDATABASE";
COMMIT;
ALTER DATABASE "$old" ALLOW_CONNECTIONS true;
SQL
    problem=""
    echo "$(date) $1 was put back. The database from before is kept as $old."
}

# Something the Owner asked for in the app, or a copy by the clock. After a failure the next try is an hour later.
work() {
    local job id what who file
    job=$(ask --field-separator ' ' --command "SELECT id, what, coalesce(asked_by_id, 0), file FROM restaurant_backupjob WHERE done_at IS NULL ORDER BY id LIMIT 1") || return
    if [ -n "$job" ]; then
        read -r id what who file <<< "$job"
        ask --command "UPDATE restaurant_backupjob SET started_at = now() WHERE id = $id"
        problem=""
        if [ "$what" = restore ]; then
            restore "$file" "$who" && return # the job is gone together with the data from before
            dropdb --if-exists "$NEW"
        elif [ "$what" = forget ]; then
            # Only ever a database that a restore set aside, whatever stands in the job.
            [[ "$file" =~ ^${PGDATABASE}_before_[0-9]{8}_[0-9]{6}$ ]] && dropdb --if-exists "$file" || problem="The data from before could not be deleted."
        else
            once true || problem="The copy could not be made. The older ones are kept."
        fi
        ask --command "UPDATE restaurant_backupjob SET done_at = now(), problem = '$problem' WHERE id = $id"
    elif [ -n "$(ask --command "
        WITH rule AS (SELECT coalesce(max(backup_every), 1) AS every, coalesce(max(backup_hour), 3) AS hour, max(backup_weekday) AS weekday, max(backup_monthday) AS monthday FROM restaurant_restaurant),
             last AS (SELECT max(at) FILTER (WHERE is_good) AS good, max(at) FILTER (WHERE NOT is_good) AS bad FROM restaurant_backup),
             -- The last day on which the hour of the copy has come, and the days of the month before and of this one that were asked for.
             today AS (SELECT (now() - make_interval(hours => hour))::date AS day FROM rule),
             months AS (SELECT least(first + monthday - 1, (first + interval '1 month')::date - 1) AS day FROM rule, today, LATERAL (VALUES (date_trunc('month', day)::date), ((date_trunc('month', day) - interval '1 month')::date)) AS starts(first)),
             planned AS (SELECT CASE
                 WHEN weekday IS NOT NULL THEN today.day - (extract(isodow FROM today.day)::int - weekday + 7) % 7
                 WHEN monthday IS NOT NULL THEN (SELECT max(months.day) FROM months WHERE months.day <= today.day)
                 END + make_time(hour, 0, 0) AS at FROM rule, today)
        SELECT 1 FROM rule, last, planned WHERE (good IS NULL OR CASE WHEN planned.at IS NULL THEN now() >= good::date + every + make_time(hour, 0, 0) ELSE good < planned.at END) AND (bad IS NULL OR bad < now() - interval '1 hour')")" ]; then
        once false
    fi
}

case ${1:-} in
    once) once ;;
    restore)
        [ -f "$FOLDER/${2:-}" ] || { echo "There is no such file. The copies are:"; ls "$FOLDER"; exit 1; }
        restore "$2" || { echo "$problem"; dropdb --if-exists "$NEW"; exit 1; } ;;
    *)
        # Whatever was being done when this service stopped did not get finished.
        ask --command "UPDATE restaurant_backupjob SET done_at = now(), problem = 'The backup service was restarted meanwhile.' WHERE started_at IS NOT NULL AND done_at IS NULL"
        while true; do
            work
            sleep 10 &
            wait $!
        done ;;
esac
