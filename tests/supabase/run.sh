#!/usr/bin/env bash
# Tests supabase/schema.sql (row-level security, triggers, storage policies) on a throwaway
# local Postgres with stand-ins for Supabase's auth and storage schemas.
set -euo pipefail
BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)
BIN=${PG_BIN:-$BIN}
DIR=$(mktemp -d)
HERE=$(cd "$(dirname "$0")" && pwd)
RUN=""
if [ "$(id -u)" = 0 ]; then chown -R postgres "$DIR" 2>/dev/null || { useradd -r postgres && chown -R postgres "$DIR"; }; RUN="runuser -u postgres --"; fi
$RUN "$BIN/initdb" -D "$DIR/db" -A trust -U postgres >/dev/null
$RUN "$BIN/pg_ctl" -D "$DIR/db" -o "-k $DIR -p 55432 -c listen_addresses=''" -l "$DIR/log" start >/dev/null
trap '$RUN "$BIN/pg_ctl" -D "$DIR/db" stop -m fast >/dev/null; rm -rf "$DIR"' EXIT
export PGOPTIONS="-c client_min_messages=warning"
P="$BIN/psql -h $DIR -p 55432 -U postgres -v ON_ERROR_STOP=1 -q -X"
$RUN $P -f "$HERE/stub.sql"
$RUN $P -f "$HERE/../../supabase/schema.sql"
$RUN $P -f "$HERE/../../supabase/schema.sql"   # idempotent
OUT=$($RUN $BIN/psql -h $DIR -p 55432 -U postgres -q -X -t -A -f "$HERE/rls-test.sql")
echo "$OUT"
echo "$OUT" | grep -q "ALL PASS"
