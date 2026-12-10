---
LICENSE: BSD-3-Clause
SOURCE: https://raw.githubusercontent.com/maplibre/demotiles/601ae60796ceceda2cbd2ed3d2ea92d17a84be4b/LICENSE
---

# MapLibre World style and basemap archive

- Revision: `601ae60796ceceda2cbd2ed3d2ea92d17a84be4b`
- Style source: [`pmtiles/vector/style.json`](https://github.com/maplibre/demotiles/blob/601ae60796ceceda2cbd2ed3d2ea92d17a84be4b/pmtiles/vector/style.json)
- Archive source: [`https://demotiles.maplibre.org/pmtiles/vector/world.pmtiles`](https://demotiles.maplibre.org/pmtiles/vector/world.pmtiles)
- License: BSD-3-Clause (style/packaging) and Public Domain / CC0 ([Natural Earth](https://www.naturalearthdata.com/) geographic data); see [LICENSE](LICENSE).
- Upstream style SHA-256: `b551034a0173a914ddf44b4d29503d4aa08589550902eacc57402759bd4c6c5f`
- Upstream `world.pmtiles` SHA-256: `9a4f4369aa49590f890b49b4885017d3623c29399c16654c2bd27238d964ae6d`

`public/map-styles/world.json` renames the source from `maplibre` to `map`,
removes the unused glyph URL (labels are rendered via browser canvas fonts),
and sets the zoom range to 0–6. It replaces the ocean background with a filled
polygon, adapts layer colors to a dark tactical palette matching the viewer
grid, and adds map credits and a notice about limited detail. Location-specific
overlays were removed.

The unmodified `world.pmtiles` archive (`3.65 MiB`, zooms 0–6) is downloaded and
SHA-256-verified during container build and baked directly into the runtime
Nginx image at `/usr/share/nginx/html/tiledata/world.pmtiles`, where the browser
reads vector tiles directly via HTTP Byte-Range requests (`206 Partial Content`).

The map footer credits MapLibre, [Natural Earth](https://www.naturalearthdata.com/)
and [MapTiler Desktop](https://www.maptiler.com/desktop/).

The runtime image includes this notice and license under
`/licenses/maplibre-demotiles/`; runtime and devkit release bundles also include
this directory under `LICENSES/`.
