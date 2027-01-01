#!/bin/sh
# Runs inside a fresh container of a Linux system as root: installs the
# package for it, runs the whole smoke test as a normal user on a virtual
# screen, and removes it again. The container needs --privileged, or the app's
# own sandbox can't start.
#   NODE    folder of a Node install
#   TOOLS   folder install.mjs filled
#   OUT     where the results go
set -eu

work="$PWD"
if command -v dnf >/dev/null; then
  dnf install -y -q xorg-x11-server-Xvfb xorg-x11-xauth procps-ng util-linux which file
  dnf install -y ./package/*.rpm
  remove() { dnf remove -y -q termix; }
elif command -v apt-get >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q xvfb xauth procps file ./package/*.deb
  remove() { apt-get remove -y -q termix; }
else
  # Arch has no package of its own, so it gets the plain archive.
  pacman -Syu --noconfirm --needed xorg-server-xvfb xorg-xauth procps-ng file \
    gtk3 nss alsa-lib libsecret libnotify mesa xdg-utils
  mkdir -p /opt/Termix
  tar -xzf package/*.tar.gz -C /opt/Termix --strip-components=1
  ln -s /opt/Termix/termix /usr/local/bin/termix
  remove() { rm -r /opt/Termix /usr/local/bin/termix; }
fi

APP="$(readlink -f "$(command -v termix)")"
if ldd "$APP" | grep "not found"; then
  echo "The package does not ask for every library it needs" >&2
  exit 1
fi
if [ "$FORMAT" != portable ]; then
  export DESKTOP_FILE=/usr/share/applications/termix.desktop
  test -f "$DESKTOP_FILE"
fi

useradd -m smoke
# An empty folder for each run, the checkout is read only.
run=/home/smoke/run
mkdir "$run"
cp -r "$work/scripts" "$work/package.json" "$run/"
chown -R smoke "$run"
export APP RESOURCES="${APP%/*}/resources" RUNNER_TEMP="$TOOLS"
code=0
runuser -u smoke -- env HOME=/home/smoke PATH="$NODE/bin:$PATH" \
  sh -c "cd $run && xvfb-run -a node scripts/desktop-smoke/smoke.mjs" || code=$?
cp -r "$run/desktop-result/." "$OUT/"
chmod -R a+rwX "$OUT"
[ "$code" = 0 ] || exit "$code"

remove
test ! -e "$APP"
if [ "$FORMAT" != portable ]; then
  PATH="$NODE/bin:$PATH" node scripts/desktop-smoke/registered.mjs
fi
echo "Termix removed"
