#!/usr/bin/env bash
# Upgrades the 26.12.2 databases in src/backend/tests/fixtures/upgrade to this
# tree on real Postgres, MySQL and MariaDB servers, checks a database from
# before 26.10 is refused, kills upgrades half way and starts them again, then
# runs the dialect-aware backend tests against each.
#
# Needs Docker. Run from anywhere:
#   bash scripts/upgrade-check.sh            # all three, side by side
#   bash scripts/upgrade-check.sh mysql      # one engine
#   KILL_STEPS=all bash scripts/upgrade-check.sh postgres
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FIXTURES="$ROOT/src/backend/tests/fixtures/upgrade"
SHARDS=3
if [ "$#" -gt 0 ]; then
  ENGINES=("$@")
else
  ENGINES=(postgres mysql mariadb)
fi

cd "$ROOT"

WORK="$(mktemp -d)"
cleanup() {
  for engine in postgres mysql mariadb; do
    docker rm -f "termix-upgrade-check-$engine" >/dev/null 2>&1 || true
  done
  rm -rf "$WORK"
}
trap cleanup EXIT

# The data is in memory: nothing here has to outlive a power cut.
start_server() {
  local name="termix-upgrade-check-$1"
  docker rm -f "$name" >/dev/null 2>&1 || true
  case "$1" in
    postgres)
      docker run -d --name "$name" -e POSTGRES_USER=termix \
        -e POSTGRES_PASSWORD=termix -p 127.0.0.1::5432 \
        --tmpfs /var/lib/postgresql/data postgres:17
      ;;
    mysql)
      docker run -d --name "$name" -e MYSQL_ROOT_PASSWORD=termix \
        -p 127.0.0.1::3306 --tmpfs /var/lib/mysql mysql:8.4 --skip-log-bin
      ;;
    mariadb)
      docker run -d --name "$name" -e MARIADB_ROOT_PASSWORD=termix \
        -p 127.0.0.1::3306 --tmpfs /var/lib/mysql mariadb:11.8
      ;;
    *)
      echo "Unknown engine $1 (postgres, mysql or mariadb)" >&2
      return 2
      ;;
  esac
}

# Over TCP: the images first start a server for setup that only has a socket.
query() {
  local engine="$1" name="termix-upgrade-check-$1"
  shift
  case "$engine" in
    postgres) docker exec -i -e PGPASSWORD=termix "$name" \
      psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U termix -d "$@" ;;
    *) docker exec -i -e MYSQL_PWD=termix "$name" \
      "$engine" -h127.0.0.1 -uroot "$@" ;;
  esac
}

create() {
  case "$1" in
    postgres) query postgres postgres -c "CREATE DATABASE $2" ;;
    *) query "$1" -e "CREATE DATABASE $2" ;;
  esac
}

# A copy of the 26.12.2 database under the given name.
restore() {
  create "$1" "$2"
  case "$1" in
    postgres) gunzip -c "$FIXTURES/26.12.2.postgres.sql.gz" | query postgres "$2" >/dev/null ;;
    *) query "$1" "$2" <"$WORK/mysql.sql" ;;
  esac
}

check_engine() {
  local engine="$1" dialect=mysql base port status=0
  start_server "$engine" >/dev/null || return 2
  port="$(docker port "termix-upgrade-check-$engine" | head -1 | sed 's/.*://')"
  if [ "$engine" = postgres ]; then
    dialect=postgres
    base="postgres://termix:termix@127.0.0.1:$port"
  else
    base="mysql://root:termix@127.0.0.1:$port"
  fi
  for _ in $(seq 1 60); do
    if create "$engine" termix_ready >/dev/null 2>&1; then break; fi
    sleep 1
  done

  for mode in upgrade refuse; do
    echo "== $mode on $engine"
    mkdir -p "$WORK/$engine-$mode"
    restore "$engine" "termix_$mode"
    DATA_DIR="$WORK/$engine-$mode" npx tsx scripts/upgrade-check.mjs \
      "$mode" "$dialect" "$base/termix_$mode" || status=1
  done

  echo "== kill the upgrade on $engine"
  local dump="$WORK/mysql.sql"
  if [ "$engine" = postgres ]; then
    dump=termix_dump
    restore postgres "$dump"
  fi
  npx tsx scripts/upgrade-kill.mjs "$dialect" "$base" "$dump" || status=1

  echo "== dialect tests on $engine"
  # The files of one part share a database and wipe it between tests.
  local parts=() part
  for part in $(seq 1 "$SHARDS"); do
    create "$engine" "termix_test_$part"
    # shellcheck disable=SC2086
    TEST_DIALECT="$dialect" TEST_DATABASE_URL="$base/termix_test_$part" \
      npx vitest run --project backend --no-file-parallelism \
      --shard="$part/$SHARDS" $TESTS >"$WORK/$engine-tests-$part.log" 2>&1 &
    parts+=("$!")
  done
  for part in $(seq 1 "$SHARDS"); do
    if wait "${parts[$((part - 1))]}"; then
      tail -5 "$WORK/$engine-tests-$part.log"
    else
      status=1
      cat "$WORK/$engine-tests-$part.log"
    fi
  done
  return "$status"
}

TESTS=$(grep -rl "test-support" src/backend/tests --include="*.test.ts")
gunzip -c "$FIXTURES/26.12.2.mysql.sql.gz" >"$WORK/mysql.sql"

pids=()
for engine in "${ENGINES[@]}"; do
  check_engine "$engine" >"$WORK/$engine.log" 2>&1 &
  pids+=("$!")
done
status=0
for i in "${!ENGINES[@]}"; do
  wait "${pids[$i]}" || status=1
  echo
  cat "$WORK/${ENGINES[$i]}.log"
done
exit "$status"
