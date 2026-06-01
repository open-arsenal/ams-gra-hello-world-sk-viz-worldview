import { describe, expect, it, vi } from 'vitest';

import {
  SOCKET_RECONNECT_DELAY_MS,
  canConnectSocket,
  scheduleSingleReconnect,
  clearReconnectTimer,
} from './websocket.js';

describe('websocket lifecycle helpers', () => {
  it('allows connection only when no active socket or inflight attempt exists', () => {
    expect(canConnectSocket(null, false)).toBe(true);
    expect(canConnectSocket({ readyState: 0 }, false)).toBe(false);
    expect(canConnectSocket({ readyState: 1 }, false)).toBe(false);
    expect(canConnectSocket({ readyState: 2 }, false)).toBe(true);
    expect(canConnectSocket({ readyState: 3 }, false)).toBe(true);
    expect(canConnectSocket(null, true)).toBe(false);
  });

  it('schedules reconnect once when no timer exists', () => {
    const setTimeoutFn = vi.fn(() => 1234);
    const onReconnect = vi.fn();

    const timerId = scheduleSingleReconnect({
      existingTimerId: null,
      delayMs: SOCKET_RECONNECT_DELAY_MS,
      onReconnect,
      setTimeoutFn,
    });

    expect(timerId).toBe(1234);
    expect(setTimeoutFn).toHaveBeenCalledTimes(1);
    expect(setTimeoutFn).toHaveBeenCalledWith(onReconnect, SOCKET_RECONNECT_DELAY_MS);
  });

  it('does not schedule reconnect when a timer already exists', () => {
    const setTimeoutFn = vi.fn(() => 99);
    const timerId = scheduleSingleReconnect({
      existingTimerId: 88,
      delayMs: SOCKET_RECONNECT_DELAY_MS,
      onReconnect: () => {},
      setTimeoutFn,
    });

    expect(timerId).toBe(88);
    expect(setTimeoutFn).not.toHaveBeenCalled();
  });

  it('clears reconnect timer when present and returns null state', () => {
    const clearTimeoutFn = vi.fn();

    expect(clearReconnectTimer(42, clearTimeoutFn)).toBeNull();
    expect(clearTimeoutFn).toHaveBeenCalledWith(42);
    expect(clearReconnectTimer(null, clearTimeoutFn)).toBeNull();
    expect(clearTimeoutFn).toHaveBeenCalledTimes(1);
  });
});
