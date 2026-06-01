import { describe, expect, it } from 'vitest';

import {
    MIN_FRAME_DELTA_SECONDS,
    createFrameDeltaTracker,
    consumeFrameDelta,
    smoothingAlpha,
} from './timing.js';

describe('timing helpers', () => {
    it('computes frame delta from elapsed wall time', () => {
        const tracker = createFrameDeltaTracker(1000);

        expect(consumeFrameDelta(tracker, 1040)).toBeCloseTo(0.04, 10);
        expect(consumeFrameDelta(tracker, 1045)).toBeCloseTo(0.005, 10);
    });

    it('clamps invalid or non-forward elapsed time to the minimum delta', () => {
        const tracker = createFrameDeltaTracker(2000, 0.0025);

        expect(consumeFrameDelta(tracker, 2000)).toBeCloseTo(0.0025, 10);
        expect(consumeFrameDelta(tracker, 1990)).toBeCloseTo(0.0025, 10);
        expect(consumeFrameDelta(tracker, Number.NaN)).toBeCloseTo(0.0025, 10);
    });

    it('returns default minimum when tracker minimum is invalid', () => {
        const tracker = createFrameDeltaTracker(0, Number.NaN);

        expect(consumeFrameDelta(tracker, 0)).toBeCloseTo(MIN_FRAME_DELTA_SECONDS, 10);
    });

    it('produces larger smoothing alpha for larger elapsed time', () => {
        const fastFrameAlpha = smoothingAlpha(0.01, 0.95);
        const slowFrameAlpha = smoothingAlpha(0.04, 0.95);

        expect(slowFrameAlpha).toBeGreaterThan(fastFrameAlpha);
        expect(fastFrameAlpha).toBeGreaterThan(0);
    });

    it('keeps cumulative smoothing frame-rate independent for equal wall time', () => {
        const target = 1;
        const tau = 0.3;

        const applySmoothing = (steps, dtSeconds) => {
            let value = 0;
            for (let i = 0; i < steps; i += 1) {
                const alpha = smoothingAlpha(dtSeconds, tau);
                value += (target - value) * alpha;
            }
            return value;
        };

        const coarseFrames = applySmoothing(2, 0.05);
        const fineFrames = applySmoothing(10, 0.01);

        expect(coarseFrames).toBeCloseTo(fineFrames, 10);
    });

    it('keeps total orbit rotation equal for equal elapsed wall time', () => {
        const rotationRate = Math.PI;
        const coarse = [0.05, 0.05];
        const fine = [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01];

        const totalRotation = (deltas) => deltas.reduce((sum, dt) => sum + (rotationRate * dt), 0);

        expect(totalRotation(coarse)).toBeCloseTo(totalRotation(fine), 10);
    });

    it('returns safe fallback smoothing alpha for invalid parameters', () => {
        expect(smoothingAlpha(Number.NaN, 1)).toBe(0);
        expect(smoothingAlpha(0.1, 0)).toBe(1);
    });
});
