import { describe, expect, it } from 'vitest';
import { WeixinQrPollController, type WeixinPollPayload } from './weixinQrPoll';

function createManualTimers() {
  let nextId = 1;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = nextId++;
        pending.set(id, { fn, ms });
        return id;
      },
      clearTimeout: (id: number) => {
        pending.delete(id);
      },
    },
    flushNext: () => {
      const first = pending.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      pending.delete(id);
      entry.fn();
      return true;
    },
    pendingCount: () => pending.size,
  };
}

describe('US-03F4 WeixinQrPollController serial single-flight polling', () => {
  it('never sends a second poll before the previous result returns, and chains serially on wait/scaned', () => {
    const sent: WeixinPollPayload[] = [];
    const { timers, flushNext, pendingCount } = createManualTimers();
    const ctrl = new WeixinQrPollController((p) => {
      sent.push(p);
      return true;
    }, timers);

    expect(ctrl.start('https://ilinkai.weixin.qq.com', 'qr_1')).toBe(true);
    expect(sent).toHaveLength(1);
    expect(ctrl.isInFlight).toBe(true);
    expect(pendingCount()).toBe(0);

    // Waiting response schedules exactly one next poll after yield
    expect(ctrl.handleResult({ ok: true, qrcode: 'qr_1', status: 'wait' })).toEqual({ kind: 'wait' });
    expect(sent).toHaveLength(1);
    expect(pendingCount()).toBe(1);
    expect(flushNext()).toBe(true);
    expect(sent).toHaveLength(2);

    // Scanned transitions cleanly and schedules next single-flight poll
    expect(ctrl.handleResult({ ok: true, qrcode: 'qr_1', status: 'scaned' })).toEqual({ kind: 'scaned' });
    expect(flushNext()).toBe(true);
    expect(sent).toHaveLength(3);

    // Confirmed stops polling permanently
    expect(ctrl.handleResult({ ok: true, qrcode: 'qr_1', status: 'confirmed' })).toEqual({ kind: 'confirmed' });
    expect(pendingCount()).toBe(0);
    expect(ctrl.isInFlight).toBe(false);
  });

  it('ignores stale responses after QR refresh or modal close', () => {
    const sent: WeixinPollPayload[] = [];
    const { timers, pendingCount } = createManualTimers();
    const ctrl = new WeixinQrPollController((p) => {
      sent.push(p);
      return true;
    }, timers);

    ctrl.start('https://ilinkai.weixin.qq.com', 'qr_old');
    const seq1 = ctrl.sessionSeq;
    ctrl.start('https://ilinkai.weixin.qq.com', 'qr_new');
    expect(ctrl.sessionSeq).toBeGreaterThan(seq1);

    // Stale result for qr_old MUST be ignored without stopping qr_new
    expect(ctrl.handleResult({ ok: true, qrcode: 'qr_old', status: 'confirmed' })).toEqual({ kind: 'ignore' });
    expect(ctrl.isInFlight).toBe(true);

    // Closing modal stops controller; late results are ignored
    ctrl.stop();
    expect(ctrl.handleResult({ ok: true, qrcode: 'qr_new', status: 'wait' })).toEqual({ kind: 'ignore' });
    expect(pendingCount()).toBe(0);
  });

  it('surfaces backend poll errors instead of swallowing them and handles offline send=false', () => {
    const { timers, flushNext } = createManualTimers();
    let offlineHits = 0;
    let online = true;
    const ctrl = new WeixinQrPollController(
      () => online,
      timers,
      () => {
        offlineHits += 1;
      },
    );

    ctrl.start('https://ilinkai.weixin.qq.com', 'qr_err');
    // Transient backend error surfaces message and schedules retry
    expect(ctrl.handleResult({ ok: false, qrcode: 'qr_err', error: '网络超时' })).toEqual({
      kind: 'error',
      error: '网络超时',
      retrying: true,
    });

    // When WS disconnects before retry fires, controller stops cleanly and notifies offline
    online = false;
    flushNext();
    expect(offlineHits).toBe(1);
    expect(ctrl.isInFlight).toBe(false);

    // Starting while offline immediately returns false and resets state
    expect(ctrl.start('https://ilinkai.weixin.qq.com', 'qr_off')).toBe(false);
    expect(offlineHits).toBe(2);
  });
});
