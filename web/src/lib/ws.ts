import type { WsEnvelope } from '@/types/musedesk';

class HostSocketClient {
  private ws: WebSocket | null = null;
  private hostId = '';
  private reconnectTimer: number | null = null;
  private onEnvelope: ((env: WsEnvelope) => void) | null = null;

  connect(hostId: string, onEnvelope: (env: WsEnvelope) => void) {
    this.disconnect();
    if (!hostId) return;
    this.hostId = hostId;
    this.onEnvelope = onEnvelope;
    this.open();
  }

  private open() {
    if (!this.hostId) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/client?hostId=${encodeURIComponent(this.hostId)}`);
    this.ws = ws;
    const expectedHost = this.hostId;

    ws.onopen = () => {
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
  }
}

export const hostWS = new HostSocketClient();
