import { HostSocketClient, type WsConnectionStatus } from '@musedesk/core';

export type { WsConnectionStatus };

export const HOST_SYNC_CAPABILITIES = ['paged_history_v1'] as const;

export const hostWS = new HostSocketClient({
  syncCapabilities: [...HOST_SYNC_CAPABILITIES],
});

export function sendHostSync(): boolean {
  return hostWS.send('host.sync', '', '', {
    capabilities: [...HOST_SYNC_CAPABILITIES],
  });
}

let debouncedHostSyncTimer: ReturnType<typeof setTimeout> | null = null;

export function clearDebouncedHostSync(): void {
  if (debouncedHostSyncTimer !== null) {
    clearTimeout(debouncedHostSyncTimer);
    debouncedHostSyncTimer = null;
  }
}

export function requestHostSyncDebounced(delayMs = 800): void {
  clearDebouncedHostSync();
  const wait = Math.max(800, delayMs);
  debouncedHostSyncTimer = setTimeout(() => {
    debouncedHostSyncTimer = null;
    sendHostSync();
  }, wait);
}
