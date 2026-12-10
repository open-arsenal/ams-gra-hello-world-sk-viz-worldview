#!/bin/sh
set -eu

escape_js_single_quoted() {
  printf '%s' "$1" | tr -d '\n\r' | sed -e 's/\\/\\\\/g' -e "s/'/\\\\'/g"
}

emit_entry() {
  key="$1"
  value="$2"
  if [ -n "$value" ]; then
    printf "  %s: '%s',\n" "$key" "$(escape_js_single_quoted "$value")"
  fi
}

# Style filename values must remain invalid rather than having CR/LF silently stripped.
# Full filename/path validation belongs to the browser resolver.
emit_map_entry() {
  case "$2" in
    *[!a-zA-Z0-9._/-]*) emit_entry "$1" '!invalid-map-value!' ;;
    *) emit_entry "$1" "$2" ;;
  esac
}

# Map source accepts root-relative paths and http(s):// URLs (including query strings),
# while rejecting control characters and whitespace rather than silently stripping them.
emit_map_source_entry() {
  if [ -z "$2" ]; then
    return 0
  fi
  cleaned="$(printf '%s' "$2" | LC_ALL=C tr -d '\000-\040\177')"
  if [ "$cleaned" != "$2" ]; then
    emit_entry "$1" '!invalid-map-value!'
  else
    emit_entry "$1" "$2"
  fi
}

resolve_graupel_upstream() {
  raw_upstream="${GRAUPEL_UPSTREAM:-}"
  if [ -n "$raw_upstream" ]; then
    candidate="$raw_upstream"
    case "$candidate" in
      http://*) candidate="${candidate#http://}" ;;
      https://*) candidate="${candidate#https://}" ;;
      ws://*) candidate="${candidate#ws://}" ;;
      wss://*) candidate="${candidate#wss://}" ;;
    esac
    candidate="${candidate%%/*}"
    case "$candidate" in
      *:*) ;;
      *) candidate="${candidate}:21400" ;;
    esac
    host_part="${candidate%:*}"
    port_part="${candidate##*:}"
    if [ -n "$host_part" ] && [ -n "$port_part" ] && [ "${host_part}:${port_part}" = "$candidate" ]; then
      case "$host_part" in
        *[!a-zA-Z0-9._-]*) ;;
        *)
          case "$port_part" in
            *[!0-9]*) ;;
            *)
              printf '%s\n' "$candidate"
              return 0
              ;;
          esac
          ;;
      esac
    fi
    printf '%s\n' "40-runtime-config.sh: warning: ignoring invalid GRAUPEL_UPSTREAM" >&2
  fi

  if getent hosts host.containers.internal >/dev/null 2>&1; then
    printf '%s\n' "host.containers.internal:21400"
    return 0
  fi

  if getent hosts host.docker.internal >/dev/null 2>&1; then
    printf '%s\n' "host.docker.internal:21400"
    return 0
  fi

  printf '%s\n' "169.254.1.2:21400"
}

output_path="${WORLDVIEW_RUNTIME_CONFIG_PATH:-/tmp/runtime-config.js}"

{
  echo 'window.__WORLDVIEW_CONFIG__ = {'
  emit_entry 'WORLDVIEW_WS_URL' "${WORLDVIEW_WS_URL:-}"
  emit_map_entry 'WORLDVIEW_MAP_STYLE' "${WORLDVIEW_MAP_STYLE:-}"
  emit_map_source_entry 'WORLDVIEW_MAP_SOURCE' "${WORLDVIEW_MAP_SOURCE:-}"
  emit_map_source_entry 'WORLDVIEW_MAP_FILE' "${WORLDVIEW_MAP_FILE:-}"
  emit_entry 'WORLDVIEW_TILE_URL_TEMPLATE' "${WORLDVIEW_TILE_URL_TEMPLATE:-}"
  emit_entry 'WORLDVIEW_OWNSHIP_DIS_ENTITY_ID' "${WORLDVIEW_OWNSHIP_DIS_ENTITY_ID:-}"
  emit_entry 'WORLDVIEW_SIM_CENTER_LAT' "${WORLDVIEW_SIM_CENTER_LAT:-}"
  emit_entry 'WORLDVIEW_SIM_CENTER_LON' "${WORLDVIEW_SIM_CENTER_LON:-}"
  emit_entry 'WORLDVIEW_NAMESPACE_UUID' "${WORLDVIEW_NAMESPACE_UUID:-}"
  emit_entry 'WORLDVIEW_PLATFORM_SYSTEM_NAME' "${WORLDVIEW_PLATFORM_SYSTEM_NAME:-}"
  emit_entry 'WORLDVIEW_MISSION_NAME' "${WORLDVIEW_MISSION_NAME:-}"
  emit_entry 'WORLDVIEW_ENTITY_STALE_SECONDS' "${WORLDVIEW_ENTITY_STALE_SECONDS:-}"
  emit_entry 'WORLDVIEW_ENTITY_REAP_SECONDS' "${WORLDVIEW_ENTITY_REAP_SECONDS:-}"
  emit_entry 'WORLDVIEW_RAY_TTL_MS' "${WORLDVIEW_RAY_TTL_MS:-}"
  emit_entry 'WORLDVIEW_UCI_HEALTH_STALE_SECONDS' "${WORLDVIEW_UCI_HEALTH_STALE_SECONDS:-}"
  echo '};'
} > "$output_path"

nginx_conf_path="${WORLDVIEW_NGINX_CONF_PATH:-/etc/nginx/conf.d/default.conf}"
nginx_conf_dir="$(dirname "$nginx_conf_path")"

if [ -n "${WORLDVIEW_NGINX_CONF_PATH:-}" ] || { [ -d "$nginx_conf_dir" ] && [ -w "$nginx_conf_dir" ]; }; then
  graupel_upstream="$(resolve_graupel_upstream)"
  ipv6_listen_directive=""
  if [ -f "${WORLDVIEW_IF_INET6_PATH:-/proc/net/if_inet6}" ]; then
    ipv6_listen_directive="
    listen  [::]:8080;"
  fi
  security_headers_server='    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Content-Security-Policy "base-uri '\''self'\''; frame-ancestors '\''self'\''; object-src '\''none'\''" always;'
  security_headers_loc=$(printf '%s\n' "${security_headers_server}" | sed 's/^/    /')
  cat > "$nginx_conf_path" <<EOF
map \$http_upgrade \$connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen       8080;${ipv6_listen_directive}
    server_name  localhost;
    server_tokens off;

${security_headers_server}

    location = /health {
        access_log off;
        default_type application/json;
        add_header Cache-Control "no-store" always;
${security_headers_loc}
        return 200 '{"status":"ok"}';
    }

    location = /ready {
        access_log off;
        default_type application/json;
        add_header Cache-Control "no-store" always;
${security_headers_loc}
        return 200 '{"status":"ready"}';
    }

    location = /status {
        access_log off;
        default_type application/json;
        add_header Cache-Control "no-store" always;
${security_headers_loc}
        return 200 '{"service":"worldview","status":"ready","ready":true}';
    }

    location = /runtime-config.js {
        alias /tmp/runtime-config.js;
        add_header Cache-Control "no-store" always;
${security_headers_loc}
    }

    location / {
        root   /usr/share/nginx/html;
        index  index.html index.htm;
    }

    # Serve PMTiles archives directly via HTTP Byte-Range requests (206 Partial Content).
    # Disable gzip so Content-Length, ETag (strong), and byte offsets stay exact.
    location ^~ /tiledata/ {
        root   /usr/share/nginx/html;
        gzip   off;
        default_type application/octet-stream;
        add_header Cache-Control "public, max-age=3600";
${security_headers_loc}
    }

    location /ws {
        proxy_pass http://${graupel_upstream};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_set_header Host \$host;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
        proxy_buffering off;
    }

    error_page   500 502 503 504  /50x.html;
    location = /50x.html {
        internal;
        root   /usr/share/nginx/html;
    }
}
EOF
fi
