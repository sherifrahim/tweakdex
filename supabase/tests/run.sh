#!/usr/bin/env bash
# Applies the migrations to a throwaway Postgres 16 cluster and runs the SQL tests.
# Usage: supabase/tests/run.sh            (starts its own cluster, needs initdb/pg_ctl)
#        DATABASE_URL=... supabase/tests/run.sh   (uses an existing, EMPTY database)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"

cleanup() { :; }
if [[ -z "${DATABASE_URL:-}" ]]; then
  pgbin="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
  workdir="$(mktemp -d)"
  port="${PGPORT_TEST:-54329}"
  as_pg=()
  if [[ "$(id -u)" == "0" ]]; then
    # initdb refuses to run as root; use the postgres system user when present.
    chown postgres "$workdir"
    as_pg=(runuser -u postgres --)
  fi
  "${as_pg[@]}" "$pgbin/initdb" -D "$workdir/data" -U postgres --auth=trust >/dev/null
  "${as_pg[@]}" "$pgbin/pg_ctl" -D "$workdir/data" -o "-p $port -k $workdir -c listen_addresses=''" -l "$workdir/log" -w start >/dev/null
  cleanup() { "${as_pg[@]}" "$pgbin/pg_ctl" -D "$workdir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$workdir"; }
  trap cleanup EXIT
  DATABASE_URL="postgresql://postgres@/postgres?host=$workdir&port=$port"
fi

psql_run() { psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }

echo "applying shim"
psql_run -f "$here/shim.sql"
for f in "$root"/migrations/*.sql; do
  echo "applying $(basename "$f")"
  psql_run -f "$f"
done
psql_run -v worker_password="'test-only-password'" -f "$root/roles/worker_role.sql"
psql_run -f "$root/seed.sql"
psql_run -f "$root/seed.sql"   # seed must be idempotent

psql_run -f "$here/helpers.sql"
psql_run -f "$here/fixtures.sql"

status=0
errlog="$(mktemp)"
for t in "$here"/test_*.sql; do
  if psql_run -f "$t" >/dev/null 2>"$errlog"; then
    echo "PASS $(basename "$t")"
  else
    echo "FAIL $(basename "$t")"
    sed 's/^/    /' "$errlog"
    status=1
  fi
done
rm -f "$errlog"
exit $status
