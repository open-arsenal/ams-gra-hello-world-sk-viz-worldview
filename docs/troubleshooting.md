# Troubleshooting

This guide provides solutions to common issues encountered when building, integrating, or running worldview.

## Integration & Build Issues

### Dependency Resolution Failures
**Symptoms:** The build system cannot find worldview or its required dependencies.
**Cause:** Incorrect registry configuration, missing credentials, or version mismatches.
**Solution:**
1. Verify you are authenticated with the correct artifact registry.
2. Check the dependency version specified in your build manifest against the available versions.

## Common Runtime Issues

### Initialization Errors
**Symptoms:** The module fails to initialize or crashes on startup.
**Cause:** Invalid configuration or missing environment variables.
**Solution:**
1. Check the logs for specific configuration parsing errors.
2. Ensure all required configuration values and environment variables are provided.

### Graupel WebSocket Disconnected or Reconnecting
**Symptoms:** The viewer loads at `http://localhost:21500`, but the live feed status remains `Connecting` or `Reconnecting`.
**Cause:** Graupel is not running on port `21400`, the container host gateway is unreachable from the Worldview Nginx container, or an explicit `WORLDVIEW_WS_URL` / `GRAUPEL_UPSTREAM` override points to an unreachable address.
**Solution:**
1. Verify Graupel is running and listening on port `21400`.
2. Inspect `/etc/nginx/conf.d/default.conf` inside `cesiumjs-client` to confirm the `proxy_pass` upstream under `location /ws` (`host.containers.internal:21400`, `169.254.1.2:21400`, or your `GRAUPEL_UPSTREAM` override).
3. If Graupel runs on another host or port, set `GRAUPEL_UPSTREAM=<host>:<port>` on `cesiumjs-client` (to route through Worldview's `/ws` proxy) or set `WORLDVIEW_WS_URL=ws://<host>:<port>` (when the browser can reach Graupel directly).

## Optional map failures

The map footer reports map errors separately from the live-feed status. Missing
map data does not prevent the client from starting or displaying the grid and
live entities. Browser console entries prefixed `[worldview map]` include a
diagnostic code.

| Code / symptom | Check and recovery |
|---|---|
| `invalid-configuration` | Check `WORLDVIEW_MAP_STYLE` and `WORLDVIEW_MAP_FILE` against [the filename rules](configuration.md). For host `./tiledata/region.pmtiles`, use `/tiledata/region.pmtiles`. Do not include spaces in either setting. |
| `invalid-style` | Check that `/map-styles/<name>.json` returns the selected style as JSON, not a 404 or an HTML page. Use a client image that includes that style. |
| `metadata-unavailable` | Check that the archive exists under host `./tiledata` (the default `world.pmtiles` archive is seeded automatically by `cesiumjs-client` at startup when `./tiledata` is writable), the tile server is reachable, and `/<archive-name>/metadata` returns JSON. Worldview allows five seconds for the complete response. |
| `source-layer-mismatch` | The tile server does not list all the layers required by the selected style. Use `world.json` with MapLibre `world.pmtiles`, or `v4.json` with Protomaps v4 data. Renaming the file does not change its data. |
| `provider-failed` / `provider-timeout` | Check the browser console for graphics (WebGL) or map-renderer errors. The renderer has ten seconds to start after the style loads and any archive check finishes. |
| `tile-failed` | Check tile responses and server logs. Look for browser errors about blocked access to the tile server (CORS) or HTTP requests from an HTTPS page. The map layer is removed when the renderer reports a tile error. |
| Empty/partial map without a reported error | Inspect tile and font requests in the browser. A successful response (HTTP 200) or a matching layer list does not guarantee that the map or its labels will display correctly. Check that the style matches the map data. |
| Unhealthy tileserver, healthy client | The tile-server health check reads the selected archive. A failed check does not prevent client startup or live updates. |

When `WORLDVIEW_TILE_URL_TEMPLATE` is set, Worldview does not check that the
server's data matches the style. HTTPS pages need HTTPS tile and font URLs.
Use addresses the browser can reach. For example, an HTTP page with tiles
served on port `22501` uses
`WORLDVIEW_TILE_URL_TEMPLATE=http://<tile-host>:22501/world/{z}/{x}/{y}.mvt`
for `world.pmtiles`; replace `<tile-host>` with the tile server's hostname.

Worldview does not retry map loading automatically. Correct the data or settings,
recreate affected containers after changing settings
(`podman-compose up -d --force-recreate`), then reload the page. Restart the tile
server after replacing a map archive.

## Getting Help

If you encounter an issue not listed here:
1. Gather the relevant logs, build output, and configuration files.
2. Note the host environment and version being used.
3. Open an issue on the issue tracker with the collected details.
