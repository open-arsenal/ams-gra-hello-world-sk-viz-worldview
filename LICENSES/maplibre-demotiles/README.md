---
LICENSE: BSD-3-Clause
SOURCE: https://raw.githubusercontent.com/maplibre/demotiles/601ae60796ceceda2cbd2ed3d2ea92d17a84be4b/LICENSE
---

# MapLibre World style

- Revision: `601ae60796ceceda2cbd2ed3d2ea92d17a84be4b`
- Source: [`pmtiles/vector/style.json`](https://github.com/maplibre/demotiles/blob/601ae60796ceceda2cbd2ed3d2ea92d17a84be4b/pmtiles/vector/style.json)
- License: BSD-3-Clause; see [LICENSE](LICENSE).
- Upstream style SHA-256: `b551034a0173a914ddf44b4d29503d4aa08589550902eacc57402759bd4c6c5f`

`public/map-styles/world.json` renames the source from `maplibre` to `map`, uses
Worldview's configured tile and font URLs, and sets the zoom range to 0–6. It
replaces the ocean background with a filled polygon, adapts layer colors to a dark
tactical palette matching the viewer grid, and adds map credits and a notice
about limited detail. Location-specific overlays were removed.

This notice covers the included style. The `world.pmtiles` archive is downloaded
separately and is not included in images or releases.

The map footer credits MapLibre, [Natural Earth](https://www.naturalearthdata.com/)
and [MapTiler Desktop](https://www.maptiler.com/desktop/).

The runtime image includes this notice and license under
`/licenses/maplibre-demotiles/`; runtime and devkit release bundles also include
this directory under `LICENSES/`.
