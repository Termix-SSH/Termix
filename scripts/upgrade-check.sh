#!/usr/bin/env bash
# Upgrades the 26.12.2 databases in src/backend/tests/fixtures/upgrade to this
# tree on real Postgres and MySQL servers, checks a database from before
# 26.10 is refused, then runs the dialect-aware backend tests against both.
#
# Needs Docker. Run from anywhere:
#   bash scripts/upgrade-check.sh            # both engines
#   bash scripts/upgrade-check.sh mysql      # one engine
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FIXTURES="$ROOT/src/backend/tests/fixtures/upgrade"
PG="termix-upgrade-check-pg"
MY="termix-upgrade-check-mysql"
if [ "$#" -gt 0 ]; then
  DIALECTS=("$@")
else
  DIALECTS=(postgres mysql)
fi

cd "$ROOT"

WORK="$(mktemp -d)"
cleanup() {
  docker rm -f "$PG" "$MY" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

docker rm -f "$PG" "$MY" >/dev/null 2>&1 || true
docker run -d --name "$PG" -e POSTGRES_USER=termix -e POSTGRES_PASSWORD=termix \
  -e POSTGRES_DB=termix -p 127.0.0.1:55433:5432 postgres:17 >/dev/null
docker run -d --name "$MY" -e MYSQL_ROOT_PASSWORD=termix -e MYSQL_DATABASE=termix \
  -p 127.0.0.1:33307:3306 mysql:8.4 >/dev/null

wait_for() {
  for _ in $(seq 1 60); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  echo "Timed out waiting for: $*" >&2
  exit 1
}
# Over TCP: both images first start a server for setup that only has a socket.
pg() { docker exec -i -e PGPASSWORD=termix "$PG" psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U termix "$@"; }
my() { docker exec -i -e MYSQL_PWD=termix "$MY" mysql -h127.0.0.1 -uroot "$@"; }
wait_for pg -d termix -c "SELECT 1"
wait_for my -e "SELECT 1"

# A fresh copy of the 26.12.2 database under the given name.
restore() {
  case "$1" in
    postgres)
      pg -d postgres -c "DROP DATABASE IF EXISTS $2" -c "CREATE DATABASE $2" 2>/dev/null
      gunzip -c "$FIXTURES/26.12.2.postgres.sql.gz" | pg -d "$2" >/dev/null
      ;;
    mysql)
      my -e "DROP DATABASE IF EXISTS $2; CREATE DATABASE $2"
      gunzip -c "$FIXTURES/26.12.2.mysql.sql.gz" | my "$2"
      ;;
  esac
}

TESTS=$(grep -rl "test-support" src/backend/tests --include="*.test.ts")

status=0
for dialect in "${DIALECTS[@]}"; do
  case "$dialect" in
    postgres) base="postgres://termix:termix@127.0.0.1:55433" ;;
    mysql) base="mysql://root:termix@127.0.0.1:33307" ;;
    *)
      echo "Unknown dialect $dialect (postgres or mysql)" >&2
      exit 2
      ;;
  esac
  for mode in upgrade refuse; do
    echo
    echo "== $mode on $dialect"
    mkdir -p "$WORK/$dialect-$mode"
    restore "$dialect" "termix_$mode"
    if ! DATA_DIR="$WORK/$dialect-$mode" npx tsx scripts/upgrade-check.mjs \
      "$mode" "$dialect" "$base/termix_$mode"; then
      status=1
    fi
  done
  echo
  echo "== dialect tests on $dialect"
  case "$dialect" in
    postgres) pg -d postgres -c "CREATE DATABASE termix_test" ;;
    mysql) my -e "CREATE DATABASE termix_test" ;;
  esac
  # One file at a time: they share the database and wipe it between tests.
  # shellcheck disable=SC2086
  if ! TEST_DIALECT="$dialect" TEST_DATABASE_URL="$base/termix_test" \
    npx vitest run --project backend --no-file-parallelism $TESTS; then
    status=1
  fi
done

exit "$status"
