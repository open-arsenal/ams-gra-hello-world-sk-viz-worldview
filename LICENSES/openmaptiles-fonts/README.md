---
LICENSE: Apache-2.0
SOURCE: https://raw.githubusercontent.com/openmaptiles/fonts/master/open-sans/LICENSE.txt
---

# Open Sans (OpenMapTiles PBF Glyphs)

- **Repository:** https://github.com/openmaptiles/fonts
- **Version:** 2.0
- **License:** Apache-2.0

## Modifications

None. Pre-built PBF glyph files downloaded from the v2.0 release archive.

## Build recipe

Downloaded at container build time in `Containerfile`:

```
curl -fsSL -o /tmp/fonts.zip https://github.com/openmaptiles/fonts/releases/download/v2.0/v2.0.zip
```

SHA-256 verified against a pinned hash.
