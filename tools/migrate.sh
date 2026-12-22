#!/usr/bin/env bash
# Applies supabase/migrations/*.sql that are not yet recorded in public.schema_migrations, in order,
# each in its own transaction (the files contain begin/commit). Safe to run repeatedly.
#
# Usage: DATABASE_URL=... tools/migrate.sh [--dry-run]
# Bootstrap: on a database set up by hand before this tool existed, files up to and including
# BOOTSTRAP_THROUGH (default 0008) are recorded as applied without running them, but only when the
# objects of 0008 exist; otherwise it stops, so nothing is guessed.
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is not set}"
DRY=${1:-}
BOOTSTRAP_THROUGH=${BOOTSTRAP_THROUGH:-0008}
DIR="$(cd "$(dirname "$0")/.." && pwd)/supabase/migrations"
export PGOPTIONS="-c client_min_messages=warning"
PSQL=(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q -At)

"${PSQL[@]}" -c "create table if not exists public.schema_migrations (
  version text primary key, applied_at timestamptz not null default now(), note text);
  alter table public.schema_migrations enable row level security;
  revoke all on public.schema_migrations from public;
  do \$\$ begin if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.schema_migrations from anon, authenticated; end if; end \$\$;"

if [ "$("${PSQL[@]}" -c "select count(*) from public.schema_migrations")" = "0" ]; then
  if [ "$("${PSQL[@]}" -c "select to_regclass('public.app_media') is not null and to_regclass('public.game_releases') is not null")" = "t" ]; then
    for f in "$DIR"/*.sql; do
      v=$(basename "$f" .sql); [[ "${v:0:4}" > "$BOOTSTRAP_THROUGH" ]] && continue
      "${PSQL[@]}" -c "insert into public.schema_migrations (version, note) values ('$v', 'recorded at bootstrap: applied by hand earlier')"
      echo "recorded (already applied by hand): $v"
    done
  elif [ "$("${PSQL[@]}" -c "select to_regclass('public.charts') is not null")" = "t" ]; then
    echo "::error::Existing schema without migration records and without 0008 objects: apply up to 0008 by hand, then rerun." >&2
    exit 1
  fi
fi

applied=0
for f in "$DIR"/*.sql; do
  v=$(basename "$f" .sql)
  [ "$("${PSQL[@]}" -c "select count(*) from public.schema_migrations where version = '$v'")" = "1" ] && continue
  if [ "$DRY" = "--dry-run" ]; then echo "would apply: $v"; continue; fi
  echo "applying: $v"
  "${PSQL[@]}" -f "$f"
  "${PSQL[@]}" -c "insert into public.schema_migrations (version) values ('$v')"
  applied=$((applied + 1))
done
echo "done: $applied migration(s) applied"
