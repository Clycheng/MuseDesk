import type { WsEnvelope } from './types';

export type WsConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** Custom RFC 6455 close code sent by Cloud Relay when a team collaborator is removed from a shared host. */
export const WS_CLOSE_MEMBERSHIP_REVOKED = 4003;

export interface HostSocketConnectOptions {
  /** HTTP/HTTPS/WS/WSS server base URL (e.g. https://musedesk.cc). Omit in browser to use current origin. */
  serverUrl?: string;
  /** Optional bearer/access token (used by mobile or self-hosted token mode). */
  accessToken?: string;
  /** Optional host.sync capabilities advertised immediately on WebSocket open/reconnect. */
  syncCapabilities?: string[];
  /** Invoked when the server closes the connection with code 4003 (membership revoked); disables auto-reconnect. */
  onRevoked?: (reason: string) => void;
}

export interface ThreadSendAttachmentPayload {
  name: string;
  mimeType: string;
  dataBase64: string;
}

/**
 * Outbound payload for `thread.send` (and compatible `message.send` / `group.message.send` frames).
 * When `voiceOrigin` is true, the host enforces the server-side Voice Security Red Line.
 */
export interface ThreadSendPayload {
  threadId: string;
  text: string;
  clientMsgId?: string;
  attachments?: ThreadSendAttachmentPayload[];
  citedSessionIds?: string[];
  voiceOrigin?: boolean;
}

function toWsBase(serverUrl?: string): string {
  if (serverUrl && serverUrl.trim()) {
    const clean = serverUrl.trim().replace(/\/+$/, '');
    if (clean.startsWith('https://')) return 'wss://' + clean.slice('https://'.length);
    if (clean.startsWith('http://')) return 'ws://' + clean.slice('http://'.length);
    if (clean.startsWith('wss://') || clean.startsWith('ws://')) return clean;
    return 'wss://' + clean;
  }
  const loc = (globalThis as { location?: { protocol: string; host: string } }).location;
  if (loc) {
    const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${loc.host}`;
  }
  return 'ws://127.0.0.1:8080';
}

/**
 * Cross-platform WebSocket relay client shared identically by Web (React 19)
 * and Mobile (Expo / React Native).
 */
export class HostSocketClient {
  private ws: WebSocket | null = null;
  private hostId = '';
  private opts: HostSocketConnectOptions = {};
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private onEnvelope: ((env: WsEnvelope) => void) | null = null;
  private onStatus: ((status: WsConnectionStatus) => void) | null = null;
  private hasConnectedOnce = false;
  private defaultSyncCapabilities: string[];

  constructor(opts?: { syncCapabilities?: string[] }) {
    this.defaultSyncCapabilities = opts?.syncCapabilities ? [...opts.syncCapabilities] : [];
  }

  connect(
    hostId: string,
    onEnvelope: (env: WsEnvelope) => void,
    onStatus?: (status: WsConnectionStatus) => void,
    opts: HostSocketConnectOptions = {},
  ) {
    this.disconnect();
    if (!hostId) return;
    this.hostId = hostId;
    this.opts = opts;
    this.onEnvelope = onEnvelope;
    this.onStatus = onStatus ?? null;
    this.hasConnectedOnce = false;
    this.open();
  }

  private open() {
    if (!this.hostId) return;
    this.onStatus?.(this.hasConnectedOnce ? 'reconnecting' : 'connecting');
    const base = toWsBase(this.opts.serverUrl);
    const params = [`hostId=${encodeURIComponent(this.hostId)}`];
    if (this.opts.accessToken) {
      params.push(`token=${encodeURIComponent(this.opts.accessToken)}`);
    }
    const ws = new WebSocket(`${base}/ws/client?${params.join('&')}`);
    this.ws = ws;
    const expectedHost = this.hostId;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.hasConnectedOnce = true;
      this.onStatus?.('connected');
      const caps = this.opts.syncCapabilities ?? this.defaultSyncCapabilities;
      this.send('host.sync', '', '', caps.length > 0 ? { capabilities: caps } : {});
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as WsEnvelope;
        this.onEnvelope?.(msg);
      } catch {
        // Ignore malformed frames
      }
    };
    ws.onclose = (ev) => {
      if (this.ws === ws && this.hostId === expectedHost) {
        if (ev && ev.code === WS_CLOSE_MEMBERSHIP_REVOKED) {
          this.ws = null;
          this.hostId = '';
          this.onStatus?.('disconnected');
          this.opts.onRevoked?.(ev.reason || 'membership_revoked');
          return;
        }
        this.onStatus?.('reconnecting');
        this.reconnectTimer = setTimeout(() => this.open(), 3000);
      }
    };
    ws.onerror = () => {
      // onclose handles reconnect cleanly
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

  sendThreadMessage(payload: ThreadSendPayload): boolean {
    const body: Record<string, unknown> = {
      threadId: payload.threadId,
      text: payload.text,
    };
    if (payload.clientMsgId) body.clientMsgId = payload.clientMsgId;
    if (payload.attachments && payload.attachments.length > 0) body.attachments = payload.attachments;
    if (payload.citedSessionIds && payload.citedSessionIds.length > 0) body.citedSessionIds = payload.citedSessionIds;
    if (payload.voiceOrigin) body.voiceOrigin = true;
    return this.send('thread.send', payload.threadId, '', body);
  }

  currentHostId(): string {
    return this.hostId;
  }

  disconnect() {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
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
