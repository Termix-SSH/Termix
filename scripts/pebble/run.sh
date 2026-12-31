#!/usr/bin/env bash
# Runs the automatic certificate against Pebble, Let's Encrypt's test server.
# Needs nginx (or its path in TERMIX_NGINX_BIN) and linux on x86-64.
set -euo pipefail

version=v2.10.3
pebble_sha=7e33cf3e426b67e9e647c44e8cc91683caa8ab331f7a99e5e27fcee291c4c7e2
dns_sha=00b2c5ef525cd8ad56cda898a7cac6169a10b0fd3f2a7456fe0cec92e7b36cb6

cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fetch() {
  local archive="$work/$1.tar.gz"
  curl -fsSL --retry 3 -o "$archive" \
    "https://github.com/letsencrypt/pebble/releases/download/$version/$1-linux-amd64.tar.gz"
  echo "$2  $archive" | sha256sum --check --quiet
  mkdir "$work/$1.d"
  tar -xzf "$archive" -C "$work/$1.d"
  install -m 755 "$work/$1.d/$1-linux-amd64/linux/amd64/$1" "$work/$1"
}

fetch pebble "$pebble_sha"
fetch pebble-challtestsrv "$dns_sha"

nginx=${TERMIX_NGINX_BIN:-$(PATH="$PATH:/usr/sbin" command -v nginx)}
TERMIX_PEBBLE_DIR=$work TERMIX_NGINX_BIN=$nginx \
  npx vitest run src/backend/tests/features/acme-ssl/pebble-live.test.ts
