#!/bin/sh
# Runs inside a fresh Fedora or Rocky container: installs the rpm, starts the
# app on a virtual screen, waits for its backend, and removes it again.
set -eu

dnf install -y -q xorg-x11-server-Xvfb xorg-x11-xauth procps-ng util-linux which
dnf install -y ./package/*.rpm

app="$(readlink -f "$(command -v termix)")"
test -f /usr/share/applications/termix.desktop
if ldd "$app" | grep "not found"; then
  echo "The package does not ask for every library it needs" >&2
  exit 1
fi

useradd -m smoke
data=/home/smoke/data
# The sandbox needs rights a container does not give.
runuser -u smoke -- env HOME=/home/smoke TERMIX_DATA_DIR="$data" \
  xvfb-run -a "$app" --no-sandbox >/tmp/termix.out 2>&1 &

log="$data/termix-main.log"
tries=0
until grep -q "Startup complete" "$log" 2>/dev/null &&
  grep -q "Backend start result: true" "$log"; do
  tries=$((tries + 1))
  if [ "$tries" -gt 120 ] || grep -q "Backend start result: false" "$log" 2>/dev/null; then
    cat /tmp/termix.out "$log" >&2 || true
    exit 1
  fi
  sleep 1
done
# Still running a moment later.
sleep 10
pgrep -u smoke -f "$app" >/dev/null
echo "Termix started"
pkill -u smoke || true

dnf remove -y -q termix
test ! -e /usr/share/applications/termix.desktop
test ! -e "$app"
echo "Termix removed"
