import { describe, expect, it } from 'vitest';
import { Cartographic, GeographicTilingScheme, QuadtreeTile } from 'cesium';

describe('patched @cesium/engine QuadtreeTile.updateCustomData', () => {
  it('cancels pending child adds and ignores unknown removals without retaining _removedCustomData', () => {
    const root = new QuadtreeTile({
      level: 0,
      x: 0,
      y: 0,
      tilingScheme: new GeographicTilingScheme(),
    });
    const children = () =>
      [root._southwestChild, root._southeastChild, root._northwestChild, root._northeastChild].filter(Boolean);
    const record = {
      positionCartographic: Cartographic.fromDegrees(-104.8214, 38.8339, 100),
      callback: () => {},
    };

    root._removedCustomData.push(record);
    root.updateCustomData();
    expect(root.customData.size).toBe(0);
    expect(children()).toEqual([]);

    root._addedCustomData.push(record);
    root.updateCustomData();
    const [child] = children();
    expect(child._addedCustomData).toEqual([record]);

    root._removedCustomData.push(record);
    root.updateCustomData();
    expect(root.customData.has(record)).toBe(false);
    expect(child._addedCustomData).toEqual([]);
    expect(child._removedCustomData).toEqual([]);
  });
});
