import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntityCollection, JulianDate } from 'cesium';

import { applyRfPulseVisibility, removeRfPulses, tickRfPulses } from './rfpulse.js';

function createViewerMock() {
  const entities = [];
  const removed = [];

  return {
    entities,
    removed,
    viewer: {
      entities: {
        add(entity) {
          entities.push(entity);
          return entity;
        },
        remove(entity) {
          removed.push(entity);
          const idx = entities.indexOf(entity);
          if (idx >= 0) entities.splice(idx, 1);
          return true;
        },
      },
    },
  };
}

function createTrackedEntity(overrides = {}) {
  return {
    entity: {
      id: 'tower-1',
      show: true,
    },
    lon: -104.8214,
    lat: 38.8339,
    alt: 100,
    renderAlt: 100,
    rfPulses: [],
    rfEmitting: true,
    rfLastSpawnTime: 0,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('rf pulse helpers', () => {
  it('spawns a pulse when the interval has elapsed', () => {
    const { viewer } = createViewerMock();
    const tracked = createTrackedEntity({ rfLastSpawnTime: 10 });
    vi.spyOn(performance, 'now').mockReturnValue(11_100);

    tickRfPulses(viewer, { 'tower-1': tracked });

    expect(tracked.rfPulses).toHaveLength(1);
    expect(tracked.rfLastSpawnTime).toBeCloseTo(11.1, 10);
  });

  it('does not spawn a pulse before interval elapses', () => {
    const { viewer } = createViewerMock();
    const tracked = createTrackedEntity({ rfLastSpawnTime: 10.5 });
    vi.spyOn(performance, 'now').mockReturnValue(11_000);

    tickRfPulses(viewer, { 'tower-1': tracked });

    expect(tracked.rfPulses).toHaveLength(0);
  });

  it('removes pulses after lifetime expiry', () => {
    const { viewer, removed } = createViewerMock();
    const color = { red: 1, green: 1, blue: 1, alpha: 0.8 };
    const tracked = createTrackedEntity({
      rfPulses: [{ birthTime: 1, color, entity: { ellipse: {}, show: true } }],
      rfEmitting: false,
    });
    vi.spyOn(performance, 'now').mockReturnValue(4_200);

    tickRfPulses(viewer, { 'tower-1': tracked });

    expect(tracked.rfPulses).toHaveLength(0);
    expect(removed).toHaveLength(1);
  });

  it('reuses pulse color reference and mutates alpha across ticks', () => {
    const { viewer } = createViewerMock();
    const tracked = createTrackedEntity({ rfLastSpawnTime: 10 });
    const nowSpy = vi.spyOn(performance, 'now');

    nowSpy.mockReturnValue(11_100);
    tickRfPulses(viewer, { 'tower-1': tracked });
    const pulse = tracked.rfPulses[0];
    const firstColorRef = pulse.color;
    const alphaAfterFirstTick = firstColorRef.alpha;

    nowSpy.mockReturnValue(12_000);
    tickRfPulses(viewer, { 'tower-1': tracked });

    expect(pulse.color).toBe(firstColorRef);
    expect(pulse.color.alpha).not.toBeCloseTo(alphaAfterFirstTick, 5);
  });

  it('updates the existing Cesium outline property through fade and expiry', () => {
    const viewer = { entities: new EntityCollection() };
    const tracked = createTrackedEntity();
    const tracks = { 'tower-1': tracked };
    const clock = vi.spyOn(performance, 'now').mockReturnValue(11_000);
    tickRfPulses(viewer, tracks);
    const pulse = tracked.rfPulses[0];
    const outline = pulse.entity.ellipse.outlineColor;
    const time = new JulianDate();
    expect(outline.getValue(time).alpha).toBeCloseTo(0.8);
    const changed = vi.fn();
    outline.definitionChanged.addEventListener(changed);
    tracked.rfEmitting = false;

    for (const [now, alpha] of [[11_900, 0.728], [12_500, 0.6], [14_000, 0]]) {
      clock.mockReturnValue(now);
      tickRfPulses(viewer, tracks);
      expect(pulse.entity.ellipse.outlineColor).toBe(outline);
      expect(outline.getValue(time).alpha).toBeCloseTo(alpha, 8);
    }
    expect(changed).toHaveBeenCalledTimes(3);
    clock.mockReturnValue(14_010);
    tickRfPulses(viewer, tracks);
    expect(viewer.entities.contains(pulse.entity)).toBe(false);
  });

  it('removes and hides pulses with explicit helper functions', () => {
    const { viewer, removed } = createViewerMock();
    const pulseA = { color: { alpha: 1 }, entity: { show: true, ellipse: {} } };
    const pulseB = { color: { alpha: 1 }, entity: { show: true, ellipse: {} } };
    const tracked = createTrackedEntity({ rfPulses: [pulseA, pulseB] });

    tracked.entity.show = false;
    applyRfPulseVisibility(tracked);

    expect(pulseA.entity.show).toBe(false);
    expect(pulseB.entity.show).toBe(false);

    removeRfPulses(tracked, viewer);

    expect(tracked.rfPulses).toEqual([]);
    expect(removed).toHaveLength(2);
  });
});
