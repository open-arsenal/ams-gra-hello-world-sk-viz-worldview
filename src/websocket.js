/** Reconnect delay for the Graupel websocket client in milliseconds. */
export const SOCKET_RECONNECT_DELAY_MS = 2000;

/** Return true when starting a new socket connection is safe. */
export function canConnectSocket(socket, connectInFlight) {
    if (connectInFlight) return false;
    if (!socket) return true;

    return socket.readyState !== 0 && socket.readyState !== 1;
}

/** Schedule a reconnect callback when no timer is pending. */
export function scheduleSingleReconnect({
    existingTimerId,
    delayMs,
    onReconnect,
    setTimeoutFn = globalThis.setTimeout,
}) {
    if (existingTimerId !== null) {
        return existingTimerId;
    }

    return setTimeoutFn(onReconnect, delayMs);
}

/** Clear a pending reconnect timer and reset timer state. */
export function clearReconnectTimer(timerId, clearTimeoutFn = globalThis.clearTimeout) {
    if (timerId !== null) {
        clearTimeoutFn(timerId);
    }
    return null;
}
