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

# Map values must remain invalid rather than having CR/LF silently stripped.
# Full filename/path validation belongs to the browser resolver.
emit_map_entry() {
  case "$2" in
    *[!a-zA-Z0-9._/-]*) emit_entry "$1" '!invalid-map-value!' ;;
    *) emit_entry "$1" "$2" ;;
  esac
}

output_path="${WORLDVIEW_RUNTIME_CONFIG_PATH:-/usr/share/nginx/html/runtime-config.js}"

{
  echo 'window.__WORLDVIEW_CONFIG__ = {'
  emit_entry 'WORLDVIEW_WS_URL' "${WORLDVIEW_WS_URL:-}"
  emit_map_entry 'WORLDVIEW_MAP_STYLE' "${WORLDVIEW_MAP_STYLE:-}"
  emit_map_entry 'WORLDVIEW_MAP_FILE' "${WORLDVIEW_MAP_FILE:-}"
  emit_entry 'WORLDVIEW_TILE_URL_TEMPLATE' "${WORLDVIEW_TILE_URL_TEMPLATE:-}"
  emit_entry 'WORLDVIEW_GLYPH_URL_TEMPLATE' "${WORLDVIEW_GLYPH_URL_TEMPLATE:-}"
  emit_entry 'WORLDVIEW_OWNSHIP_DIS_ENTITY_ID' "${WORLDVIEW_OWNSHIP_DIS_ENTITY_ID:-}"
  emit_entry 'WORLDVIEW_SIM_CENTER_LAT' "${WORLDVIEW_SIM_CENTER_LAT:-}"
  emit_entry 'WORLDVIEW_SIM_CENTER_LON' "${WORLDVIEW_SIM_CENTER_LON:-}"
  emit_entry 'WORLDVIEW_NAMESPACE_UUID' "${WORLDVIEW_NAMESPACE_UUID:-}"
  emit_entry 'WORLDVIEW_PLATFORM_SYSTEM_NAME' "${WORLDVIEW_PLATFORM_SYSTEM_NAME:-}"
  emit_entry 'WORLDVIEW_MISSION_NAME' "${WORLDVIEW_MISSION_NAME:-}"
  echo '};'
} > "$output_path"
