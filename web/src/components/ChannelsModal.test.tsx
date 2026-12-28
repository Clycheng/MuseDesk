import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface HookCell {
  value: unknown;
  deps?: unknown[];
  cleanup?: () => void;
}

const hookState = {
  cells: [] as HookCell[],
  cursor: 0,
  pendingEffects: [] as Array<{ idx: number; fn: () => undefined | (() => void); deps?: unknown[] }>,
};

function depsChanged(prev?: unknown[], next?: unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) {
        hookState.cells[idx] = { value: typeof initial === 'function' ? (initial as () => unknown)() : initial };
      }
      const setState = (next: unknown) => {
        hookState.cells[idx].value =
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookState.cells[idx].value) : next;
      };
      return [hookState.cells[idx].value, setState];
    },
    useRef: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) {
        hookState.cells[idx] = { value: { current: initial } };
      }
      return hookState.cells[idx].value;
    },
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) {
        hookState.cells[idx] = { value: null };
      }
      if (depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.pendingEffects.push({ idx, fn, deps });
      }
    },
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN',
    t: (k: string) => k,
    // Intentionally return a brand-new function reference on EVERY render (matching real useT behavior).
    pick: (zh: string, _en: string) => zh,
  }),
}));

vi.mock('@/lib/qrCode', () => ({
  renderQrImageSrc: vi.fn().mockResolvedValue('data:image/svg+xml;utf8,<svg/>'),
  sanitizeHttpUrl: (u?: string) => u || null,
}));

const sentMessages: Array<{ type: string; body: Record<string, unknown> }> = [];
vi.mock('@/lib/ws', () => ({
  hostWS: {
    send: (type: string, _t: string, _a: string, body: Record<string, unknown>) => {
      sentMessages.push({ type, body });
      return true;
    },
  },
}));

import { ChannelsModal } from './ChannelsModal';

function renderChannelsModal(open: boolean) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  ChannelsModal({ open, onClose: () => {}, threads: [], agents: [] });
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx].cleanup?.();
    hookState.cells[eff.idx].deps = eff.deps;
    const cleanup = eff.fn();
    hookState.cells[eff.idx].cleanup = typeof cleanup === 'function' ? cleanup : undefined;
  }
}

describe('US-03F4 ChannelsModal effect stability & WeChat QR flow (P0 regression)', () => {
  const listeners = new Map<string, Set<(ev: Event) => void>>();
  let timerSeq = 1;

  beforeEach(() => {
    hookState.cells = [];
    hookState.cursor = 0;
    hookState.pendingEffects = [];
    sentMessages.length = 0;
    listeners.clear();
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (ev: Event) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: Event) => void) => {
        listeners.get(type)?.delete(fn);
      },
      setTimeout: () => timerSeq++,
      clearTimeout: () => {},
    });
  });

  afterEach(() => {
    for (const cell of hookState.cells) cell?.cleanup?.();
    vi.unstubAllGlobals();
  });

  const emitEnvelope = (type: string, body: Record<string, unknown>) => {
    const ev = { detail: { type, body } } as unknown as Event;
    for (const fn of listeners.get('musedesk:ws-envelope') ?? []) fn(ev);
  };

  it('keeps WeChat QR polling alive across re-renders despite unstable pick() reference and completes confirmed login', () => {
    renderChannelsModal(true);
    expect(sentMessages.filter((m) => m.type === 'channels.status')).toHaveLength(1);

    // 1. Receive QR code -> triggers state setters + starts 1st single-flight poll
    emitEnvelope('channels.weixin.qr.result', {
      ok: true,
      qrcode: 'qr_live_1',
      qrcodeImgUrl: 'https://liteapp.weixin.qq.com/q/live1',
      baseUrl: 'https://ilinkai.weixin.qq.com',
    });
    expect(sentMessages.filter((m) => m.type === 'channels.weixin.poll')).toHaveLength(1);

    // 2. Re-render modal while still open (useT produces a brand-new pick function every render).
    // Before P0 fix, [open, pick] triggered cleanup -> stopPolling() + infinite channels.status loop.
    renderChannelsModal(true);
    renderChannelsModal(true);
    expect(sentMessages.filter((m) => m.type === 'channels.status')).toHaveLength(1);

    // 3. Poll result ("scaned" then "confirmed") MUST still be accepted by the active controller
    emitEnvelope('channels.weixin.poll.result', { ok: true, qrcode: 'qr_live_1', status: 'scaned' });
    renderChannelsModal(true);
    expect(sentMessages.filter((m) => m.type === 'channels.status')).toHaveLength(1);

    emitEnvelope('channels.weixin.poll.result', {
      ok: true,
      qrcode: 'qr_live_1',
      status: 'confirmed',
      weixin: { enabled: true, loggedIn: true, userId: 'wx_owner' },
    });
    renderChannelsModal(true);

    // Snap state updated with loggedIn=true and qrState reached confirmed
    const snapCell = hookState.cells.find((c) => {
      const v = c.value as { weixin?: { loggedIn?: boolean } } | null;
      return Boolean(v && typeof v === 'object' && v.weixin?.loggedIn === true);
    });
    expect(snapCell).toBeTruthy();

    // 4. Closing modal unregisters listener cleanly
    renderChannelsModal(false);
    expect(listeners.get('musedesk:ws-envelope')?.size ?? 0).toBe(0);
  });
});
