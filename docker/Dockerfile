# Stage 1: Install dependencies
# Base images are pinned by digest, Dependabot refreshes them. With
# SOURCE_DATE_EPOCH set (the commit time), apt reads the Debian snapshot from
# that moment, so a rebuild of the same commit gets the same packages.
# The main archive is read from 6 hours earlier: its newest snapshot can miss
# files for a while. Security fixes still come from the commit's own time.
# The builders only produce JS, so they run on the build machine's own arch
# once instead of under QEMU per target. Rolldown hangs under arm64 emulation.
FROM --platform=$BUILDPLATFORM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS deps
WORKDIR /app

ARG SOURCE_DATE_EPOCH
RUN if [ -n "$SOURCE_DATE_EPOCH" ]; then cp /etc/apt/sources.list.d/debian.sources /tmp/debian.sources && snap=$(date -u -d "@$SOURCE_DATE_EPOCH" +%Y%m%dT%H%M%SZ) && settled=$(date -u -d "@$((SOURCE_DATE_EPOCH - 21600))" +%Y%m%dT%H%M%SZ) && sed -i -e "s|http://deb.debian.org/debian-security|http://snapshot.debian.org/archive/debian-security/$snap|" -e "s|http://deb.debian.org/debian|http://snapshot.debian.org/archive/debian/$settled|" /etc/apt/sources.list.d/debian.sources; fi && \
    apt-get -o Acquire::Check-Valid-Until=false -o Acquire::Retries=5 update && apt-get install -y --no-install-recommends python3 make g++ zopfli && rm -rf /var/lib/apt/lists/* && \
    if [ -f /tmp/debian.sources ]; then mv /tmp/debian.sources /etc/apt/sources.list.d/debian.sources; fi

COPY package*.json ./
COPY packages/plugin-sdk/package.json ./packages/plugin-sdk/package.json
COPY packages/plugin-kit/package.json ./packages/plugin-kit/package.json
COPY .npmrc ./
COPY vendor ./vendor

COPY scripts/patch-ssh2.cjs ./scripts/
COPY packages/plugin-sdk/cli/patches/xterm-android-ime.cjs ./scripts/

RUN npm ci --ignore-scripts && \
    node scripts/patch-ssh2.cjs && \
    node scripts/xterm-android-ime.cjs && \
    npm cache clean --force

# Stage 2: Build frontend
FROM deps AS frontend-builder
WORKDIR /app

COPY . .

# The full build also writes the backend, which the image takes from the
# backend stage, so only the web files are kept here. No source maps ship, and
# no .woff copies of fonts, since every browser Termix runs in reads .woff2.
# zopfli writes a normal .gz some 4 percent smaller than gzip -9 does.
RUN npm cache clean --force && \
    TERMIX_RUNTIME_BASE_PATH=true NODE_OPTIONS="--max-old-space-size=3072" npm run build && \
    rm -rf dist/backend dist/plugins && \
    find dist \( -name "*.map" -o -name "*.woff" \) -delete && \
    node scripts/brotli-assets.mjs dist/assets && \
    find dist/assets -type f \( -name "*.js" -o -name "*.css" -o -name "*.mjs" \) -print0 | xargs -0 -n 20 -P 4 sh -c 'zopfli --i5 "$@" && rm "$@"' _

# Stage 3: Build backend
FROM deps AS backend-builder
WORKDIR /app

COPY . .

RUN npm run build:backend:core

# CycloneDX SBOM of the runtime dependencies, shipped in the image. The SDK's
# dist/host is only for building and testing a plugin. SQLite builds its
# tables itself, so its migrations stay out.
RUN npm run sbom && rm -rf dist/backend/backend/tests packages/plugin-sdk/dist/host && \
    find dist/backend packages/plugin-sdk/dist \( -name "*.map" -o -name "*.d.ts" \) -delete && \
    rm -rf drizzle/sqlite drizzle/*.ts

# Stage 4: Production dependencies only
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS production-deps
WORKDIR /app

ARG SOURCE_DATE_EPOCH
RUN if [ -n "$SOURCE_DATE_EPOCH" ]; then cp /etc/apt/sources.list.d/debian.sources /tmp/debian.sources && snap=$(date -u -d "@$SOURCE_DATE_EPOCH" +%Y%m%dT%H%M%SZ) && settled=$(date -u -d "@$((SOURCE_DATE_EPOCH - 21600))" +%Y%m%dT%H%M%SZ) && sed -i -e "s|http://deb.debian.org/debian-security|http://snapshot.debian.org/archive/debian-security/$snap|" -e "s|http://deb.debian.org/debian|http://snapshot.debian.org/archive/debian/$settled|" /etc/apt/sources.list.d/debian.sources; fi && \
    apt-get -o Acquire::Check-Valid-Until=false -o Acquire::Retries=5 update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/* && \
    if [ -f /tmp/debian.sources ]; then mv /tmp/debian.sources /etc/apt/sources.list.d/debian.sources; fi

COPY package*.json ./
# The plugin SDK is a workspace package core imports at runtime, so npm ci
# has to see it to link it and install its dependencies. The kit only has
# build tools, which --omit=dev leaves out, but npm ci still checks it.
COPY packages/plugin-sdk/package.json ./packages/plugin-sdk/package.json
COPY packages/plugin-kit/package.json ./packages/plugin-kit/package.json
COPY .npmrc ./
COPY vendor ./vendor

COPY scripts/patch-ssh2.cjs ./scripts/

# ssh2's native crypto is never built. With patch-ssh2.cjs its AES-GCM is as fast on
# Node's own crypto, and there is no addon to crash or rebuild.
# Peer packages (React, Vitest) and the SDK's plugin build tools are only for
# building plugins, never for running one, so they are left out. So are other
# platforms' prebuilt binaries, C sources, type files, source maps, docs, tests
# and the copies packages carry for browsers. The import at the end fails the
# build when one of those was needed.
RUN npm ci --omit=dev --omit=peer --ignore-scripts && \
    node scripts/patch-ssh2.cjs && \
    rm -rf node_modules/better-sqlite3/prebuilds && \
    npm run build-release --prefix node_modules/better-sqlite3 && \
    test -f node_modules/better-sqlite3/build/Release/better_sqlite3.node && \
    rm -rf node_modules/better-sqlite3/build/Release/obj.target node_modules/better-sqlite3/build/Release/.deps && \
    rm -rf node_modules/ssh2/lib/protocol/crypto/build && \
    cd node_modules && \
    rm -rf better-sqlite3/deps better-sqlite3/src better-sqlite3/build/deps better-sqlite3/build/Release/test_extension.node \
      node-pty cpu-features nan \
      esbuild @esbuild tailwindcss @tailwindcss lightningcss lightningcss-* .bin \
      @deadendjs @apidevtools @jridgewell jiti enhanced-resolve magic-string source-map-js tapable \
      ajv ajv-draft-04 json-schema-traverse @types/json-schema glob minipass \
      commander fs-extra jsonfile universalify tiny-typed-emitter lazy-val call-me-maybe require-from-string \
      fast-deep-equal fast-uri lodash.escaperegexp lodash.isequal \
      @simplewebauthn/browser @tanstack/react-virtual @tanstack/virtual-core @types \
      electron-updater builder-util-runtime guacamole-common-js motion framer-motion motion-dom motion-utils && \
    find @serialport/bindings-cpp/prebuilds -mindepth 1 -maxdepth 1 ! -name "linux-$(node -p process.arch)" -exec rm -rf {} + && \
    find @serialport/bindings-cpp/prebuilds -name '*.musl.node' -delete && \
    find . -type f \( -name "*.node" -o -name "*.so" -o -name "*.so.*" \) -exec sh -c 'for f; do strip --strip-unneeded "$f" 2>/dev/null || true; done' _ {} + && \
    find . -type f ! -iname "licen[cs]e*" ! -iname "copying*" ! -iname "notice*" \( -name "*.map" -o -name "*.d.ts" -o -name "*.d.mts" -o -name "*.d.cts" -o -name "*.md" -o -name "*.markdown" \
      -o -name "*.tsbuildinfo" -o -name "*.gyp" -o -name "*.gypi" -o -name "*.cc" -o -name "*.c" -o -name "*.h" -o -name "*.hpp" \
      -o -name "Makefile" -o -name "*.mk" \) -delete && \
    find . -type d -regextype posix-extended -regex '.*/node_modules/(@[^/]+/)?[^/]+/(tests?|__tests__|examples?|bench|benchmarks?|coverage|\.github)|\./(@[^/]+/)?[^/]+/(tests?|__tests__|examples?|bench|benchmarks?|coverage|\.github)' -prune -exec rm -rf {} + && \
    find . -type f \( -name ".eslintrc*" -o -name ".nycrc" -o -name ".npmignore" -o -name ".editorconfig" -o -name ".jshintrc" -o -name "*.umd.min.js" -o -name "*.esm.min.js" \) -delete && \
    rm -rf better-sqlite3/build/Release/sqlite3.a moment/min moment/src moment/dist moment-timezone/builds js-md4/doc xml2js/lib/xml2js.bc.js \
      axios/dist/browser axios/dist/esm axios/dist/axios*.js pngjs/browser.js qrcode/node_modules/pngjs/browser.js \
      hash-wasm/dist/index.esm.js isomorphic-git/index.js js-yaml/dist/browser kdbxweb/dist/kdbxweb.min.js \
      node-forge/dist node-forge/flash opentype.js/dist/opentype.mjs opentype.js/dist/*.min.* pako/dist plist/dist && \
    cd .. && \
    node -e "const D = require('better-sqlite3'); const db = new D(':memory:'); db.close(); \
      const skip = ['@noble/hashes', 'electron-updater', 'node-pty', 'guacamole-common-js', '@simplewebauthn/browser', '@tanstack/react-virtual']; \
      const names = Object.keys(require('./package.json').dependencies).filter((n) => !skip.includes(n) && !n.startsWith('@types/')); \
      Promise.all(names.map((n) => import(n))).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });" && \
    cp /usr/local/bin/node /node && strip --strip-all /node && \
    npm cache clean --force

# Stage 5: Final image
# Plain Debian (the same release the node image uses) with only the node
# binary from it, stripped. The runtime never calls npm, so it is not there.
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
WORKDIR /app

# The node user (1000:1000) the node image has, which the entrypoint maps to PUID.
COPY --from=production-deps /etc/passwd /etc/group /etc/shadow /etc/gshadow /etc/
COPY --from=production-deps /node /usr/local/bin/node

# TERMIX_FRAME_DIR: the page plugin views run in, served by Node from the UI
# build nginx also serves, so it is not copied twice.
# MALLOC_MMAP_THRESHOLD_: glibc gives big blocks back when they are freed, or
# every thread that hashed a password would keep 19 MB. MALLOC_ARENA_MAX: one
# pool of small blocks for all threads, or each keeps its own half empty one.
ENV DATA_DIR=/app/data \
    TERMIX_FRAME_DIR=/app/html/frame \
    PORT=8080 \
    NODE_OPTIONS="--max-semi-space-size=2" \
    MALLOC_MMAP_THRESHOLD_=4194304 \
    MALLOC_ARENA_MAX=1 \
    NODE_ENV=production

# nftables: plugin firewall rules when the admin adds NET_ADMIN.
# setpriv (util-linux, already in base) handles recovery privilege drop without gosu/Go CVEs.
ARG SOURCE_DATE_EPOCH
RUN if [ -n "$SOURCE_DATE_EPOCH" ]; then cp /etc/apt/sources.list.d/debian.sources /tmp/debian.sources && snap=$(date -u -d "@$SOURCE_DATE_EPOCH" +%Y%m%dT%H%M%SZ) && settled=$(date -u -d "@$((SOURCE_DATE_EPOCH - 21600))" +%Y%m%dT%H%M%SZ) && sed -i -e "s|http://deb.debian.org/debian-security|http://snapshot.debian.org/archive/debian-security/$snap|" -e "s|http://deb.debian.org/debian|http://snapshot.debian.org/archive/debian/$settled|" /etc/apt/sources.list.d/debian.sources; fi && \
    apt-get -o Acquire::Check-Valid-Until=false -o Acquire::Retries=5 update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libatomic1 nginx libnginx-mod-http-brotli-static openssl ca-certificates iputils-ping nftables && \
    update-ca-certificates && \
    command -v setpriv >/dev/null && \
    rm -rf /var/lib/apt/lists/* && \
    if [ -f /tmp/debian.sources ]; then mv /tmp/debian.sources /etc/apt/sources.list.d/debian.sources; fi && \
    # Logs and caches that hold build times, left out so rebuilds match.
    rm -rf /var/log/apt /var/log/dpkg.log /var/log/alternatives.log /var/cache/ldconfig/aux-cache \
      /var/cache/debconf/*-old /var/cache/debconf/templates.dat* /var/lib/dpkg/*-old \
      /usr/share/locale/* /usr/share/lintian /usr/share/linda && \
    # Plain copy drops ping's file capability, so it uses unprivileged ICMP
    # sockets (net.ipv4.ping_group_range) and works with every capability
    # dropped and no-new-privileges set.
    cp /usr/bin/ping /usr/bin/ping.plain && chmod 755 /usr/bin/ping.plain && \
    mv /usr/bin/ping.plain /usr/bin/ping && \
    mkdir -p /app/data /app/uploads /app/nginx /tmp/nginx /home/node && \
    chown -R node:node /app /tmp/nginx /home/node && \
    chmod 755 /app/data /app/uploads /app/nginx /tmp/nginx && \
    find /usr/share/doc -type f ! -name copyright -delete && \
    rm -rf /usr/share/man /usr/share/info

COPY docker/nginx.conf /app/nginx/nginx.conf.template
COPY docker/nginx-https.conf /app/nginx/nginx-https.conf.template
# Directives only this image's nginx has, included by the two templates.
COPY docker/nginx-image/ /app/nginx/

COPY --chown=node:node --from=frontend-builder /app/dist /app/html

COPY --chown=node:node --from=production-deps /app/node_modules /app/node_modules
COPY --chown=node:node --from=backend-builder /app/dist/backend ./dist/backend
# Target of node_modules/@termix-ssh/plugin-sdk, which core and the plugins import.
COPY --chown=node:node --from=backend-builder /app/packages/plugin-sdk/package.json ./packages/plugin-sdk/package.json
COPY --chown=node:node --from=backend-builder /app/packages/plugin-sdk/dist ./packages/plugin-sdk/dist
COPY --chown=node:node package.json ./
COPY --chown=node:node --from=backend-builder /app/sbom.cdx.json ./sbom.cdx.json
# Schema for Postgres and MySQL. Unused by the default SQLite deployment, which
# builds its tables at startup instead.
COPY --chown=node:node --from=backend-builder /app/drizzle ./drizzle

VOLUME ["/app/data"]

EXPOSE ${PORT}

COPY --chmod=755 docker/entrypoint.sh /entrypoint.sh
COPY --chmod=755 docker/termix-recover.sh /usr/local/bin/termix-recover
COPY --chmod=755 docker/termix-health.js /usr/local/bin/termix-health

# Node is already in the image, so no curl or wget is needed. Compose files
# can use the same check: test: ["CMD", "termix-health"]
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD ["termix-health"]

CMD ["/entrypoint.sh"]
