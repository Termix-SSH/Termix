#!/bin/sh
set -e

PUID=${PUID:-1000}
PGID=${PGID:-1000}
DATA_DIR=${DATA_DIR:-/app/data}

# Each plugin's data folder belongs to that plugin's own user, so it is left
# out here. The launcher puts its group right before core starts.
chown_data() {
    find "$2" -path "$2/plugin-data/*" -prune -o -exec chown -h "$1" {} + 2>/dev/null || true
}

if [ "$(id -u)" = "0" ] && [ "$TERMIX_PLUGIN_LAUNCHER" != "1" ]; then
    if [ "$PUID" = "0" ]; then
        echo "Running as root (PUID=0, PGID=$PGID)"
        chown_data root:root "$DATA_DIR"
        [ -n "$TERMIX_BACKUP_DIR" ] && { mkdir -p "$TERMIX_BACKUP_DIR" 2>/dev/null || true; }
        chown -R root:root /app/uploads /tmp/nginx 2>/dev/null || true
    else
        echo "Setting up user permissions (PUID: $PUID, PGID: $PGID)..."

        CUR_UID=$(id -u node 2>/dev/null || echo 1000)
        CUR_GID=$(id -g node 2>/dev/null || echo 1000)
        [ "$PGID" != "$CUR_GID" ] && { groupmod -o -g "$PGID" node 2>/dev/null || true; }
        [ "$PUID" != "$CUR_UID" ] && { usermod -o -u "$PUID" node 2>/dev/null || true; }

        chown_data node:node "$DATA_DIR"
        # Only the folder itself, since it may be a share with other things in it.
        if [ -n "$TERMIX_BACKUP_DIR" ]; then
            mkdir -p "$TERMIX_BACKUP_DIR" 2>/dev/null && chown node:node "$TERMIX_BACKUP_DIR" 2>/dev/null || true
        fi
        find /app/uploads /tmp/nginx \( ! -user node -o ! -group node \) -exec chown -h node:node {} + 2>/dev/null || true
        # /app/html is patched in place below, unless it is read-only.
        if [ -w /app/html ]; then
            find /app/html \( ! -user node -o ! -group node \) -exec chown -h node:node {} + 2>/dev/null || true
        fi

        echo "User node is now UID: $PUID, GID: $PGID"
    fi

    # The root launcher runs the rest of this script, and so core, as the
    # node user, and starts each plugin as its own user.
    if [ "$PUID" = "0" ]; then
        export TERMIX_LAUNCHER_UID=0 TERMIX_LAUNCHER_GID=0
    else
        TERMIX_LAUNCHER_UID=$(id -u node)
        TERMIX_LAUNCHER_GID=$(id -g node)
        export TERMIX_LAUNCHER_UID TERMIX_LAUNCHER_GID
    fi
    exec node --disable-sigusr1 dist/backend/backend/plugins/sandbox/launcher/main.js "$0" "$@"
fi

# Data restored from a backup goes in place before its settings are read.
if [ -f "$DATA_DIR/.restore/state.json" ]; then
    DATA_DIR="$DATA_DIR" node /app/dist/backend/backend/server-backup/swap-cli.js || true
fi

RUNTIME_ENABLE_SSL_SET=${ENABLE_SSL+x}
RUNTIME_ENABLE_SSL=${ENABLE_SSL-}
RUNTIME_SSL_PORT_SET=${SSL_PORT+x}
RUNTIME_SSL_PORT=${SSL_PORT-}
RUNTIME_SSL_CERT_PATH_SET=${SSL_CERT_PATH+x}
RUNTIME_SSL_CERT_PATH=${SSL_CERT_PATH-}
RUNTIME_SSL_KEY_PATH_SET=${SSL_KEY_PATH+x}
RUNTIME_SSL_KEY_PATH=${SSL_KEY_PATH-}
RUNTIME_SSL_DOMAIN_SET=${SSL_DOMAIN+x}
RUNTIME_SSL_DOMAIN=${SSL_DOMAIN-}

if [ -f "$DATA_DIR/.env" ]; then
    echo "Loading persisted SSL settings from $DATA_DIR/.env"
    while IFS= read -r line || [ -n "$line" ]; do
        line="${line%$(printf '\r')}"
        case "$line" in
            ''|'#'*) continue ;;
        esac
        case "$line" in
            export\ *) line="${line#export }" ;;
        esac
        case "$line" in
            *=*)
                key="${line%%=*}"
                val="${line#*=}"
                key=$(printf '%s' "$key" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
                case "$key" in
                    ''|[0-9]*|*[!A-Za-z0-9_]*) continue ;;
                esac
                case "$val" in
                    \"*\") val="${val#\"}"; val="${val%\"}" ;;
                    \'*\') val="${val#\'}"; val="${val%\'}" ;;
                esac
                # Core seals its data with the keys in this file, so they win.
                eval "outside=\${$key-}"
                case "$key" in
                    ENABLE_SSL|SSL_PORT|SSL_CERT_PATH|SSL_KEY_PATH|SSL_DOMAIN) ;;
                    *)
                        if [ -n "$outside" ] && [ -n "$val" ] && [ "$outside" != "$val" ]; then
                            echo "WARNING: $key in $DATA_DIR/.env is used, not the one set for the container"
                        fi
                        ;;
                esac
                export "$key=$val"
                ;;
        esac
    done < "$DATA_DIR/.env"
fi

[ "$RUNTIME_ENABLE_SSL_SET" = "x" ] && ENABLE_SSL=$RUNTIME_ENABLE_SSL
[ "$RUNTIME_SSL_PORT_SET" = "x" ] && SSL_PORT=$RUNTIME_SSL_PORT
[ "$RUNTIME_SSL_CERT_PATH_SET" = "x" ] && SSL_CERT_PATH=$RUNTIME_SSL_CERT_PATH
[ "$RUNTIME_SSL_KEY_PATH_SET" = "x" ] && SSL_KEY_PATH=$RUNTIME_SSL_KEY_PATH
[ "$RUNTIME_SSL_DOMAIN_SET" = "x" ] && SSL_DOMAIN=$RUNTIME_SSL_DOMAIN

export PORT=${PORT:-8080}
export ENABLE_SSL=${ENABLE_SSL:-false}
export SSL_PORT=${SSL_PORT:-8443}
export SSL_CERT_PATH=${SSL_CERT_PATH:-$DATA_DIR/ssl/termix.crt}
export SSL_KEY_PATH=${SSL_KEY_PATH:-$DATA_DIR/ssl/termix.key}
export TERMIX_SSL_TERMINATED_BY_NGINX=true

echo "Configuring web UI to run on port: $PORT"

if [ "$ENABLE_SSL" = "true" ]; then
    echo "SSL enabled - using HTTPS configuration with redirect"
    NGINX_CONF_SOURCE="/app/nginx/nginx-https.conf.template"
else
    echo "SSL disabled - using HTTP-only configuration (default)"
    NGINX_CONF_SOURCE="/app/nginx/nginx.conf.template"
fi

escape_sed_repl() {
    printf '%s' "$1" | sed 's/[\\&|]/\\&/g'
}

mkdir -p /tmp/nginx
sed \
    -e 's|\${PORT}|'"$(escape_sed_repl "$PORT")"'|g' \
    -e 's|\${SSL_PORT}|'"$(escape_sed_repl "$SSL_PORT")"'|g' \
    -e 's|\${SSL_CERT_PATH}|'"$(escape_sed_repl "$SSL_CERT_PATH")"'|g' \
    -e 's|\${SSL_KEY_PATH}|'"$(escape_sed_repl "$SSL_KEY_PATH")"'|g' \
    "$NGINX_CONF_SOURCE" > /tmp/nginx/nginx.conf

# Which proxies may set the client IP through X-Forwarded-For. Unset keeps
# the private ranges in the template.
if [ -n "$TRUSTED_PROXIES" ]; then
    REAL_IP_LINES=""
    for proxy in $(echo "$TRUSTED_PROXIES" | tr ',' ' '); do
        case "$proxy" in
            *[!0-9a-fA-F:./]*) echo "Ignoring invalid TRUSTED_PROXIES entry: $proxy" ;;
            *) REAL_IP_LINES="${REAL_IP_LINES}    set_real_ip_from ${proxy};\n" ;;
        esac
    done
    echo "Trusting X-Forwarded-For from: $TRUSTED_PROXIES"
    awk -v lines="$REAL_IP_LINES" '
        /# BEGIN TRUSTED_PROXIES/ { printf "%s", lines; skip = 1; next }
        /# END TRUSTED_PROXIES/ { skip = 0; next }
        !skip
    ' /tmp/nginx/nginx.conf > /tmp/nginx/nginx.conf.tmp
    mv /tmp/nginx/nginx.conf.tmp /tmp/nginx/nginx.conf
fi

if [ "$ENABLE_SSL" = "true" ] && [ "$PORT" = "$SSL_PORT" ]; then
    echo "HTTP and HTTPS use port $SSL_PORT; disabling the HTTP redirect listener"
    sed -i '/# BEGIN HTTP_REDIRECT_SERVER/,/# END HTTP_REDIRECT_SERVER/d' /tmp/nginx/nginx.conf
fi

# Rootless Podman and IPv6 only networks reach the container over IPv6. The
# templates keep one listen line each, since installs without Docker edit them.
IPV6_ADDRESSES=${IPV6_ADDRESSES:-/proc/net/if_inet6}
if grep -q . "$IPV6_ADDRESSES" 2>/dev/null; then
    awk '{ print } /^[[:space:]]*listen [0-9]+/ { sub(/listen /, "listen [::]:"); print }' \
        /tmp/nginx/nginx.conf > /tmp/nginx/nginx.conf.tmp
    mv /tmp/nginx/nginx.conf.tmp /tmp/nginx/nginx.conf
fi

mkdir -p "$DATA_DIR" /app/uploads
chmod 755 /app/uploads 2>/dev/null || true
if [ "$TERMIX_PLUGIN_LAUNCHER" = "1" ]; then
    # Plugins run as their own users: they may pass through the data folder
    # and read plugin code, never the database, keys or settings.
    chmod 711 "$DATA_DIR" 2>/dev/null || true
    for entry in "$DATA_DIR"/* "$DATA_DIR"/.[!.]*; do
        [ -e "$entry" ] || continue
        case "$(basename "$entry")" in
            plugins|plugin-data) ;;
            *) chmod -R go-rwx "$entry" 2>/dev/null || true ;;
        esac
    done
    [ -d "$DATA_DIR/plugins" ] && chmod -R a+rX "$DATA_DIR/plugins" 2>/dev/null || true
else
    chmod 755 "$DATA_DIR" 2>/dev/null || true
fi

if [ -w "$DATA_DIR" ]; then
    echo "Data directory is writable"
else
    echo "ERROR: The data folder $DATA_DIR is not writable (read only mount or wrong owner). Termix keeps its database there and can't start until it can write to it."
    ls -ld "$DATA_DIR"
fi

if [ "$ENABLE_SSL" = "true" ]; then
    echo "Checking SSL certificate configuration..."
    SSL_CERT_DIR=$(dirname "$SSL_CERT_PATH")
    SSL_KEY_DIR=$(dirname "$SSL_KEY_PATH")
    mkdir -p "$SSL_CERT_DIR" "$SSL_KEY_DIR"
    chmod 755 "$SSL_CERT_DIR" "$SSL_KEY_DIR" 2>/dev/null || true

    DOMAIN=${SSL_DOMAIN:-localhost}
    
    if [ -f "$SSL_CERT_PATH" ] && [ -f "$SSL_KEY_PATH" ]; then
        echo "SSL certificates found, checking validity..."
        
        if openssl x509 -in "$SSL_CERT_PATH" -checkend 2592000 -noout >/dev/null 2>&1; then
            echo "SSL certificates are valid and will be reused for domain: $DOMAIN"
        else
            SUBJECT=$(openssl x509 -in "$SSL_CERT_PATH" -noout -subject 2>/dev/null | sed 's/^subject=//')
            ISSUER=$(openssl x509 -in "$SSL_CERT_PATH" -noout -issuer 2>/dev/null | sed 's/^issuer=//')
            # Only replace our own self-signed certificate. A CA-issued one is
            # kept until it expires, even when nothing renews it.
            if [ -n "$SUBJECT" ] && [ "$SUBJECT" = "$ISSUER" ]; then
                echo "Self-signed SSL certificate is expired or expiring soon, regenerating..."
                rm -f "$SSL_CERT_PATH" "$SSL_KEY_PATH"
            else
                echo "WARNING: SSL certificate expires within 30 days and was not issued by Termix. Renew it."
            fi
        fi
    else
        echo "SSL certificates not found, will generate new ones..."
    fi
    
    if [ ! -f "$SSL_CERT_PATH" ] || [ ! -f "$SSL_KEY_PATH" ]; then
        echo "Generating SSL certificates for domain: $DOMAIN"
        SSL_OPENSSL_CONF="$SSL_CERT_DIR/openssl.conf"

        # A browser only takes an address from an IP entry.
        case "$DOMAIN" in
            *:*) DOMAIN_ENTRY=IP.4 ;;
            *[!0-9.]*) DOMAIN_ENTRY=DNS.1 ;;
            *) DOMAIN_ENTRY=IP.4 ;;
        esac

        cat > "$SSL_OPENSSL_CONF" << EOF
[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
req_extensions = v3_req

[dn]
C=US
ST=State
L=City
O=Termix
OU=IT Department
CN=$DOMAIN

[v3_req]
basicConstraints = CA:FALSE
keyUsage = nonRepudiation, digitalSignature, keyEncipherment
subjectAltName = @alt_names

[alt_names]
$DOMAIN_ENTRY = $DOMAIN
DNS.2 = localhost
DNS.3 = 127.0.0.1
IP.1 = 127.0.0.1
IP.2 = ::1
IP.3 = 0.0.0.0
EOF

        openssl genrsa -out "$SSL_KEY_PATH" 2048

        openssl req -new -x509 -key "$SSL_KEY_PATH" -out "$SSL_CERT_PATH" -days 365 -config "$SSL_OPENSSL_CONF" -extensions v3_req

        chmod 600 "$SSL_KEY_PATH" 2>/dev/null || true
        chmod 644 "$SSL_CERT_PATH" 2>/dev/null || true

        rm -f "$SSL_OPENSSL_CONF"
        
        echo "SSL certificates generated successfully for domain: $DOMAIN"
    fi
fi

# A read-only root filesystem (or a user that can't write /app/html) keeps
# immutable assets linked from /app/html and copies only the two files patched
# at startup into /tmp/html.
HTML_DIR=/app/html
if touch /app/html/.write-test 2>/dev/null; then
    rm -f /app/html/.write-test
else
    echo "/app/html is read-only, serving the frontend from /tmp/html"
    rm -rf /tmp/html
    mkdir -p /tmp/html
    for item in /app/html/*; do
        [ -e "$item" ] || continue
        base=$(basename "$item")
        case "$base" in
            index.html|sw.js) cp "$item" "/tmp/html/$base" ;;
            *) ln -s "$item" "/tmp/html/$base" ;;
        esac
    done
    HTML_DIR=/tmp/html
    sed -i 's|root /app/html;|root /tmp/html;|g' /tmp/nginx/nginx.conf
fi

# Inject runtime BASE_PATH into frontend before nginx starts serving requests.
if [ -n "$BASE_PATH" ]; then
    echo "Injecting BASE_PATH: $BASE_PATH"
    # Strip trailing slash for use as a path prefix
    CLEAN_BASE_PATH="${BASE_PATH%/}"
    case "$CLEAN_BASE_PATH" in
        /*) ;;
        *) echo "BASE_PATH must start with /" >&2; exit 1 ;;
    esac
    case "$CLEAN_BASE_PATH" in
        *[!A-Za-z0-9_./~-]*) echo "BASE_PATH contains unsupported characters" >&2; exit 1 ;;
    esac
    SAFE_BASE_PATH=$(escape_sed_repl "$CLEAN_BASE_PATH")
    [ -f "$HTML_DIR/index.html" ] && sed -i "s|name=\"termix-base-path\" content=\"\"|name=\"termix-base-path\" content=\"$SAFE_BASE_PATH\"|g" "$HTML_DIR/index.html"
    # Patch sw.js static asset paths with the base path prefix
    [ -f "$HTML_DIR/sw.js" ] && sed -i "s|__TERMIX_SW_BASE_PATH__|$SAFE_BASE_PATH|g" "$HTML_DIR/sw.js"
else
    # No base path - replace placeholder with empty string so paths stay absolute from root
    [ -f "$HTML_DIR/sw.js" ] && sed -i 's|__TERMIX_SW_BASE_PATH__||g' "$HTML_DIR/sw.js"
fi

echo "Starting nginx..."
# With PUID=0 the workers stay root too, or they could not use the same files.
if [ "$(id -u)" = "0" ]; then
    nginx -e /tmp/nginx/error.log -c /tmp/nginx/nginx.conf -g "user root;"
else
    nginx -e /tmp/nginx/error.log -c /tmp/nginx/nginx.conf
fi

echo "Starting backend services..."
cd /app
export NODE_ENV=production

if [ -f "package.json" ]; then
    VERSION=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -n 1)
    if [ -n "$VERSION" ]; then
        export VERSION
    else
        echo "Warning: Could not extract version from package.json"
    fi
else
    echo "Warning: package.json not found"
fi

exec node --disable-sigusr1 dist/backend/backend/starter.js
