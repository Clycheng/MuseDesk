import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, Thread } from '@/types/musedesk';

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

import { AppleSelect } from './AppleSelect';
import { ChannelsFeishuPanel } from './ChannelsFeishuPanel';
import { ChannelsModal } from './ChannelsModal';
import { ChannelsWeixinPanel } from './ChannelsWeixinPanel';

type AnyEl = ReactElement<Record<string, unknown>>;

function collectText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (isValidElement(node)) return collectText((node.props as { children?: ReactNode }).children);
  return '';
}

function findByType<TProps = Record<string, unknown>>(node: ReactNode, targetType: unknown): ReactElement<TProps> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findByType<TProps>(item, targetType);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    if (node.type === targetType) return node as ReactElement<TProps>;
    return findByType<TProps>((node.props as { children?: ReactNode }).children, targetType);
  }
  return null;
}

function findAllByType(node: ReactNode, targetType: unknown, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAllByType(item, targetType, out);
    return out;
  }
  if (isValidElement(node)) {
    if (node.type === targetType) out.push(node as AnyEl);
    findAllByType((node.props as { children?: ReactNode }).children, targetType, out);
  }
  return out;
}

function renderChannelsModal(open: boolean, threads: Thread[] = [], agents: Agent[] = []) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = ChannelsModal({ open, onClose: () => {}, threads, agents });
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx].cleanup?.();
    hookState.cells[eff.idx].deps = eff.deps;
    const cleanup = eff.fn();
    hookState.cells[eff.idx].cleanup = typeof cleanup === 'function' ? cleanup : undefined;
  }
  return tree;
}

const sampleAgents: Agent[] = [
  {
    id: 'h1:a1',
    rawId: 'a1',
    hostId: 'h1',
    name: '林深',
    role: '研发助手',
    engine: 'Codex',
    grad: 1,
    workspace: '/code/app',
    status: 'idle',
  },
];

const sampleThreads: Thread[] = [
  {
    id: 'h1:t1',
    rawId: 't1',
    hostId: 'h1',
    type: 'dm',
    name: '林深',
    agentId: 'h1:a1',
    members: ['h1:a1'],
    lead: 'h1:a1',
    workspace: '/code/app',
    workspaceId: 'ws_app',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
  },
];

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

  it('switches default bound thread and handles WeChat pause/unlink actions', () => {
    let tree = renderChannelsModal(true, sampleThreads, sampleAgents);
    emitEnvelope('channels.status.result', {
      defaultThreadId: '',
      weixin: { enabled: true, loggedIn: true, userId: 'wx_boss' },
      channels: [{ kind: 'weixin', enabled: true, configured: true, state: 'connected' }],
    });
    tree = renderChannelsModal(true, sampleThreads, sampleAgents);

    const selectEl = findByType<{ onChange: (v: string) => void }>(tree, AppleSelect);
    expect(selectEl).not.toBeNull();
    selectEl?.props.onChange('t1');
    expect(sentMessages.some((m) => m.type === 'channels.setDefaultThread' && m.body.threadId === 't1')).toBe(true);

    const wxPanelEl = findByType<Parameters<typeof ChannelsWeixinPanel>[0]>(tree, ChannelsWeixinPanel);
    expect(wxPanelEl).not.toBeNull();
    const wxRendered = ChannelsWeixinPanel(wxPanelEl!.props);
    expect(collectText(wxRendered)).toContain('wx_boss');
    const wxButtons = findAllByType(wxRendered, 'button');
    const pauseBtn = wxButtons.find((b) => collectText(b).includes('暂停轮询'))!;
    const unlinkBtn = wxButtons.find((b) => collectText(b).includes('解绑微信'))!;
    (pauseBtn.props.onClick as () => void)();
    (unlinkBtn.props.onClick as () => void)();

    expect(sentMessages.some((m) => m.type === 'channels.weixin.toggle' && m.body.enabled === false && m.body.logout === false)).toBe(true);
    expect(sentMessages.some((m) => m.type === 'channels.weixin.toggle' && m.body.enabled === false && m.body.logout === true)).toBe(true);
  });

  it('switches to Feishu tab, toggles Feishu/Lark domain, saves config, and displays ok/error feedback', () => {
    let tree = renderChannelsModal(true, sampleThreads, sampleAgents);
    emitEnvelope('channels.status.result', {
      feishu: { enabled: true, appId: 'cli_init', hasAppSecret: false, domain: 'feishu' },
      channels: [{ kind: 'feishu', enabled: true, configured: true, state: 'disconnected' }],
    });
    tree = renderChannelsModal(true, sampleThreads, sampleAgents);

    const feishuTabBtn = findAllByType(tree, 'button').find((b) => collectText(b).includes('飞书长连接'))!;
    (feishuTabBtn.props.onClick as () => void)();
    tree = renderChannelsModal(true, sampleThreads, sampleAgents);

    let fsPanelEl = findByType<Parameters<typeof ChannelsFeishuPanel>[0]>(tree, ChannelsFeishuPanel);
    expect(fsPanelEl).not.toBeNull();
    let fsRendered = ChannelsFeishuPanel(fsPanelEl!.props);

    // Switch domain to Lark and fill App ID & Secret
    const larkBtn = findAllByType(fsRendered, 'button').find((b) => collectText(b).includes('Lark (Global)'))!;
    (larkBtn.props.onClick as () => void)();
    const inputs = findAllByType(fsRendered, 'input');
    (inputs[0].props.onChange as (e: { target: { value: string } }) => void)({ target: { value: ' cli_new_123 ' } });
    (inputs[1].props.onChange as (e: { target: { value: string } }) => void)({ target: { value: ' sec_xyz ' } });
    tree = renderChannelsModal(true, sampleThreads, sampleAgents);

    fsPanelEl = findByType<Parameters<typeof ChannelsFeishuPanel>[0]>(tree, ChannelsFeishuPanel)!;
    fsRendered = ChannelsFeishuPanel(fsPanelEl.props);
    const saveBtn = findAllByType(fsRendered, 'button').find((b) => collectText(b).includes('保存并连接飞书'))!;
    (saveBtn.props.onClick as () => void)();

    expect(
      sentMessages.some(
        (m) =>
          m.type === 'channels.feishu.save' &&
          m.body.appId === 'cli_new_123' &&
          m.body.appSecret === 'sec_xyz' &&
          m.body.domain === 'lark' &&
          m.body.enabled === true,
      ),
    ).toBe(true);

    // Error response displays server error text
    emitEnvelope('channels.feishu.result', { ok: false, error: '无效的 App Secret' });
    tree = renderChannelsModal(true, sampleThreads, sampleAgents);
    fsPanelEl = findByType<Parameters<typeof ChannelsFeishuPanel>[0]>(tree, ChannelsFeishuPanel)!;
    expect(collectText(ChannelsFeishuPanel(fsPanelEl.props))).toContain('无效的 App Secret');

    // Success response clears secret and displays saved confirmation
    emitEnvelope('channels.feishu.result', {
      ok: true,
      feishu: { enabled: true, appId: 'cli_new_123', hasAppSecret: true, domain: 'lark' },
    });
    tree = renderChannelsModal(true, sampleThreads, sampleAgents);
    fsPanelEl = findByType<Parameters<typeof ChannelsFeishuPanel>[0]>(tree, ChannelsFeishuPanel)!;
    expect(fsPanelEl.props.fsAppSecret).toBe('');
    expect(collectText(ChannelsFeishuPanel(fsPanelEl.props))).toContain('飞书长连接配置已保存到本机并启动连接！');
  });
});
