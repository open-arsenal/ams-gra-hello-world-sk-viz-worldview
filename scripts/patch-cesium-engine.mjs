#!/usr/bin/env node
// Patches @cesium/engine@26.3.0 terrain-height retention bugs:
// 1. QuadtreeTile.updateCustomData: ignore unknown removals and cancel pending child adds.
// 2. Scene.initializeFrame: clone camera.positionCartographic before updateHeight registration.

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PATCHES = [
  {
    file: 'Source/Scene/QuadtreeTile.js',
    from: [
      '    for (let i = 0; i < removed.length; ++i) {',
      '      const data = /** @type {*} */ (removed[i]);',
      '      if (customData.has(data)) {',
      '        customData.delete(data);',
      '      }',
      '',
      '      const child = childTileAtPosition(this, data.positionCartographic);',
      '      child._removedCustomData.push(data);',
      '    }',
    ].join('\n'),
    to: [
      '    for (let i = 0; i < removed.length; ++i) {',
      '      const data = /** @type {*} */ (removed[i]);',
      '      if (!customData.delete(data)) {',
      '        continue;',
      '      }',
      '',
      '      const child = childTileAtPosition(this, data.positionCartographic);',
      '      const pending = child._addedCustomData.indexOf(data);',
      '      if (pending !== -1) {',
      '        child._addedCustomData.splice(pending, 1);',
      '      } else {',
      '        child._removedCustomData.push(data);',
      '      }',
      '    }',
    ].join('\n'),
  },
  {
    file: 'Source/Scene/Scene.js',
    from: [
      '    const cartographic = this.camera.positionCartographic;',
      '    this._removeUpdateHeightCallback = this.updateHeight(',
    ].join('\n'),
    to: [
      '    const cartographic = Cartographic.clone(this.camera.positionCartographic);',
      '    this._removeUpdateHeightCallback = this.updateHeight(',
    ].join('\n'),
  },
];

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cesiumPkg = createRequire(join(rootDir, 'package.json')).resolve('cesium/package.json');
const engineDir = dirname(createRequire(cesiumPkg).resolve('@cesium/engine/package.json'));

let patched = 0;
for (const { file, from, to } of PATCHES) {
  const target = join(engineDir, file);
  const src = readFileSync(target, 'utf8');
  if (src.includes(to)) continue;
  if (!src.includes(from)) {
    throw new Error(`Expected block not found in ${target}; review scripts/patch-cesium-engine.mjs`);
  }
  writeFileSync(target, src.replace(from, to), 'utf8');
  patched += 1;
}

console.log(`[patch-cesium-engine] ${patched ? `patched ${patched} file(s)` : 'already patched'}`);
