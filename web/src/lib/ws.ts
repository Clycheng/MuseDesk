import type { WsEnvelope } from '@/types/musedesk';

export type WsConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

class HostSocketClient {
  private ws: WebSocket | null = null;
  private hostId = '';
  private reconnectTimer: number | null = null;
  private onEnvelope: ((env: WsEnvelope) => void) | null = null;
  private onStatus: ((status: WsConnectionStatus) => void) | null = null;
  private hasConnectedOnce = false;

  connect(hostId: string, onEnvelope: (env: WsEnvelope) => void, onStatus?: (status: WsConnectionStatus) => void) {
    this.disconnect();
    if (!hostId) return;
    this.hostId = hostId;
    this.onEnvelope = onEnvelope;
    this.onStatus = onStatus ?? null;
    this.hasConnectedOnce = false;
    this.open();
  }

  private open() {
    if (!this.hostId) return;
    this.onStatus?.(this.hasConnectedOnce ? 'reconnecting' : 'connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/client?hostId=${encodeURIComponent(this.hostId)}`);
    this.ws = ws;
    const expectedHost = this.hostId;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.hasConnectedOnce = true;
      this.onStatus?.('connected');
      this.send('host.sync', '', '', {});
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as WsEnvelope;
        this.onEnvelope?.(msg);
      } catch {
        // Ignore malformed frames
      }
    };
    ws.onclose = () => {
      if (this.ws === ws && this.hostId === expectedHost) {
        this.onStatus?.('reconnecting');
        this.reconnectTimer = window.setTimeout(() => this.open(), 3000);
      }
    };
  }

  send(type: string, threadId = '', agentId = '', body: Record<string, unknown> = {}): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(
      JSON.stringify({
        v: 1,
        id: `c_${Date.now()}`,
        type,
        hostId: this.hostId,
        threadId,
        agentId,
        ts: Date.now(),
        body,
      }),
    );
    return true;
  }

  currentHostId(): string {
    return this.hostId;
  }

  disconnect() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.hostId = '';
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // noop
      }
      this.ws = null;
    }
    this.onStatus?.('idle');
  }
}

export const hostWS = new HostSocketClient();
