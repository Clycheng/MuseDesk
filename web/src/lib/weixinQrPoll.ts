export interface WeixinPollPayload {
  baseUrl: string;
  qrcode: string;
}

export interface WeixinPollResultBody {
  ok?: boolean;
  qrcode?: string;
  status?: string;
  error?: string;
}

export type WeixinPollDecision =
  | { kind: 'ignore' }
  | { kind: 'wait' }
  | { kind: 'scaned' }
  | { kind: 'confirmed' }
  | { kind: 'expired' }
  | { kind: 'error'; error: string; retrying: boolean };

export interface WeixinPollTimers {
  setTimeout: (fn: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
}

const DEFAULT_NEXT_POLL_MS = 350;
const DEFAULT_ERROR_RETRY_MS = 3000;

/**
 * Serial single-flight long-poll controller for Tencent iLink WeChat ClawBot QR login.
 * Guarantees at most ONE in-flight `channels.weixin.poll` request per QR session so
 * concurrent requests never race and consume iLink's one-shot `bot_token`.
 */
export class WeixinQrPollController {
  private seq = 0;
  private active: WeixinPollPayload | null = null;
  private inFlight = false;
  private timerId: number | null = null;
  private readonly sendPoll: (payload: WeixinPollPayload) => boolean;
  private readonly timers: WeixinPollTimers;
  private readonly onOffline?: () => void;

  constructor(
    sendPoll: (payload: WeixinPollPayload) => boolean,
    timers?: WeixinPollTimers,
    onOffline?: () => void,
  ) {
    this.sendPoll = sendPoll;
    this.timers = timers ?? {
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (id) => window.clearTimeout(id),
    };
    this.onOffline = onOffline;
  }

  get sessionSeq(): number {
    return this.seq;
  }

  get isInFlight(): boolean {
    return this.inFlight;
  }

  start(baseUrl: string, qrcode: string): boolean {
    this.stop();
    const cleanQr = qrcode.trim();
    if (!cleanQr) return false;
    this.active = { baseUrl, qrcode: cleanQr };
    return this.dispatchOnce(this.seq);
  }

  stop(): void {
    this.seq += 1;
    this.active = null;
    this.inFlight = false;
    if (this.timerId !== null) {
      this.timers.clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  handleResult(body: WeixinPollResultBody): WeixinPollDecision {
    if (!this.active) return { kind: 'ignore' };
    const respQr = typeof body.qrcode === 'string' ? body.qrcode.trim() : '';
    if (respQr && respQr !== this.active.qrcode) {
      return { kind: 'ignore' };
    }
    this.inFlight = false;
    const expectedSeq = this.seq;

    if (body.ok === false) {
      const errText = String(body.error || '轮询微信扫码状态失败');
      const isTerminal = body.status === 'confirmed' || body.status === 'expired';
      if (isTerminal) {
        this.stop();
        return { kind: 'error', error: errText, retrying: false };
      }
      this.scheduleNext(expectedSeq, DEFAULT_ERROR_RETRY_MS);
      return { kind: 'error', error: errText, retrying: true };
    }

    const st = String(body.status || 'wait');
    if (st === 'confirmed') {
      this.stop();
      return { kind: 'confirmed' };
    }
    if (st === 'expired') {
      this.stop();
      return { kind: 'expired' };
    }
    this.scheduleNext(expectedSeq, DEFAULT_NEXT_POLL_MS);
    return st === 'scaned' ? { kind: 'scaned' } : { kind: 'wait' };
  }

  private scheduleNext(expectedSeq: number, delayMs: number): void {
    if (this.timerId !== null) {
      this.timers.clearTimeout(this.timerId);
    }
    this.timerId = this.timers.setTimeout(() => {
      this.timerId = null;
      this.dispatchOnce(expectedSeq);
    }, delayMs);
  }

  private dispatchOnce(expectedSeq: number): boolean {
    if (expectedSeq !== this.seq || !this.active || this.inFlight) return false;
    this.inFlight = true;
    const ok = this.sendPoll(this.active);
    if (!ok) {
      this.inFlight = false;
      this.stop();
      this.onOffline?.();
      return false;
    }
    return true;
  }
}
