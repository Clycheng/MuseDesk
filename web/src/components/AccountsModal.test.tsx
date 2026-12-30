import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineKey } from '@/types/musedesk';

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
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: { current: initial } };
      return hookState.cells[idx].value;
    },
    useMemo: <T,>(fn: () => T, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: fn(), deps };
      }
      return hookState.cells[idx].value as T;
    },
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN',
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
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

import { AccountAddInlineForm } from './AccountAddInlineForm';
import { AccountPoolCard } from './AccountPoolCard';
import { type AccountPoolItem, type AccountPoolSnapshot, AccountsModal } from './AccountsModal';
import { ConfirmDialog } from './ConfirmDialog';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderModal(open: boolean, snapshot: AccountPoolSnapshot | null, initialEngine: EngineKey = 'Codex', onClose = () => {}) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = AccountsModal({ open, initialEngine, snapshot, onClose });
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx]?.cleanup?.();
    const cleanup = eff.fn();
    hookState.cells[eff.idx] = {
      value: null,
      deps: eff.deps,
      cleanup: typeof cleanup === 'function' ? cleanup : undefined,
    };
  }
  return tree;
}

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

const sampleAccounts: AccountPoolItem[] = [
  {
    id: 'codex_default',
    engine: 'codex',
    name: 'Default',
    isDefault: true,
    active: true,
    loggedIn: true,
    accountLabel: 'main@dev',
    planLabel: 'Pro',
    usedPercent: 40,
    hasQuota: true,
    loginCmd: 'codex login',
  },
  {
    id: 'codex_backup',
    engine: 'codex',
    name: '备用号',
    isDefault: false,
    active: false,
    loggedIn: true,
    accountLabel: 'backup@dev',
    usedPercent: 10,
    hasQuota: true,
    loginCmd: 'CODEX_HOME=~/.musedesk/profiles/b codex login',
  },
  {
    id: 'claude_work',
    engine: 'claude',
    name: '公司号',
    isDefault: false,
    active: false,
    loggedIn: false,
    usedPercent: 0,
    hasQuota: false,
    loginCmd: 'CLAUDE_CONFIG_DIR=~/.musedesk/profiles/w claude login',
  },
];

const sampleSnapshot: AccountPoolSnapshot = {
  autoRotate: true,
  activeByEngine: { codex: 'codex_default' },
  accounts: sampleAccounts,
};

describe('AccountsModal modular split, WS actions, and timer cleanup', () => {
  const winListeners = new Map<string, Set<(ev: Event) => void>>();
  const docListeners = new Map<string, Set<(ev: Event) => void>>();

  beforeEach(() => {
    resetHooks();
    sentMessages.length = 0;
    winListeners.clear();
    docListeners.clear();
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: (type: string, fn: (ev: Event) => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)?.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: Event) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    });
    vi.stubGlobal('document', {
      addEventListener: (type: string, fn: (ev: Event) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)?.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: Event) => void) => {
        docListeners.get(type)?.delete(fn);
      },
    });
  });

  afterEach(() => {
    resetHooks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const emitEnvelope = (type: string, body: Record<string, unknown>) => {
    const ev = { detail: { type, body } } as unknown as Event;
    for (const fn of winListeners.get('musedesk:ws-envelope') ?? []) fn(ev);
  };

  it('switches engine tabs, triggers setActive/setAutoRotate, validates empty add, and submits accounts.add', () => {
    let tree = renderModal(true, sampleSnapshot, 'Codex');
    expect(sentMessages.filter((m) => m.type === 'accounts.list')).toHaveLength(1);

    // 2 Codex cards rendered initially
    const codexCards = findAllByType(tree, AccountPoolCard);
    expect(codexCards).toHaveLength(2);
    const backupCardRendered = AccountPoolCard(codexCards[1].props as unknown as Parameters<typeof AccountPoolCard>[0]);
    const useBtn = findAllByType(backupCardRendered, 'button').find((b) => collectText(b).includes('切换使用'))!;
    (useBtn.props.onClick as () => void)();
    expect(sentMessages.some((m) => m.type === 'accounts.setActive' && m.body.engine === 'codex' && m.body.accountId === 'codex_backup')).toBe(true);

    // Toggle autoRotate
    const modalButtons = findAllByType(tree, 'button');
    const autoBtn = modalButtons.find((b) => String(b.props.className).includes('w-10.5'))!;
    (autoBtn.props.onClick as () => void)();
    expect(sentMessages.some((m) => m.type === 'accounts.setAutoRotate' && m.body.enabled === false)).toBe(true);

    // Switch to Claude tab -> renders 1 unlogged Claude account
    const claudeTabBtn = modalButtons.find((b) => collectText(b).startsWith('Claude'))!;
    (claudeTabBtn.props.onClick as () => void)();
    tree = renderModal(true, sampleSnapshot, 'Codex');
    const claudeCards = findAllByType(tree, AccountPoolCard);
    expect(claudeCards).toHaveLength(1);

    // Open inline add form -> empty name blocked with error feedback
    let addFormEl = findByType<Parameters<typeof AccountAddInlineForm>[0]>(tree, AccountAddInlineForm)!;
    addFormEl.props.onStartAdd();
    tree = renderModal(true, sampleSnapshot, 'Codex');
    addFormEl = findByType<Parameters<typeof AccountAddInlineForm>[0]>(tree, AccountAddInlineForm)!;
    addFormEl.props.onCreate();
    tree = renderModal(true, sampleSnapshot, 'Codex');
    expect(collectText(tree)).toContain('请先给新账号起个好认的别名');
    expect(sentMessages.filter((m) => m.type === 'accounts.add')).toHaveLength(0);

    // Fill nickname via preset/input and submit
    addFormEl = findByType<Parameters<typeof AccountAddInlineForm>[0]>(tree, AccountAddInlineForm)!;
    addFormEl.props.onChangeName(' 公司备用号 ');
    tree = renderModal(true, sampleSnapshot, 'Codex');
    addFormEl = findByType<Parameters<typeof AccountAddInlineForm>[0]>(tree, AccountAddInlineForm)!;
    addFormEl.props.onCreate();
    expect(sentMessages.some((m) => m.type === 'accounts.add' && m.body.engine === 'claude' && m.body.name === '公司备用号')).toBe(true);
  });

  it('clears probeTimerRef on accounts.state & unmount, clears copyTimerRef on unmount, and deletes via ConfirmDialog', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    let tree = renderModal(true, sampleSnapshot, 'Claude');
    const claudeCardEl = findByType<Parameters<typeof AccountPoolCard>[0]>(tree, AccountPoolCard)!;

    // 1. Trigger probe -> sends accounts.probe, then accounts.state arrives and clears probeTimerRef
    claudeCardEl.props.onProbe('claude_work');
    expect(sentMessages.some((m) => m.type === 'accounts.probe' && m.body.engine === 'claude' && m.body.accountId === 'claude_work')).toBe(true);
    tree = renderModal(true, sampleSnapshot, 'Claude');
    expect(findByType<Parameters<typeof AccountPoolCard>[0]>(tree, AccountPoolCard)!.props.probing).toBe(true);

    emitEnvelope('accounts.state', {});
    expect(clearSpy).toHaveBeenCalledTimes(1);
    tree = renderModal(true, sampleSnapshot, 'Claude');
    expect(findByType<Parameters<typeof AccountPoolCard>[0]>(tree, AccountPoolCard)!.props.probing).toBe(false);

    // 2. Start another probe + copy loginCmd -> both timers active, then unmount clears both
    const card2 = findByType<Parameters<typeof AccountPoolCard>[0]>(tree, AccountPoolCard)!;
    card2.props.onProbe('claude_work');
    card2.props.onCopy('claude_work', 'CLAUDE_CONFIG_DIR=~/.musedesk/profiles/w claude login');
    expect(writeText).toHaveBeenCalledWith('CLAUDE_CONFIG_DIR=~/.musedesk/profiles/w claude login');

    // 3. Open ConfirmDialog and confirm delete -> sends accounts.delete
    card2.props.onRequestDelete(sampleAccounts[2]);
    tree = renderModal(true, sampleSnapshot, 'Claude');
    const dialogEl = findByType<{ open: boolean; onConfirm: () => void }>(tree, ConfirmDialog)!;
    expect(dialogEl.props.open).toBe(true);
    dialogEl.props.onConfirm();
    expect(sentMessages.some((m) => m.type === 'accounts.delete' && m.body.accountId === 'claude_work')).toBe(true);

    // 4. Closing modal clears both active probeTimerRef and copyTimerRef cleanly
    const clearsBeforeClose = clearSpy.mock.calls.length;
    renderModal(false, sampleSnapshot, 'Claude');
    expect(clearSpy.mock.calls.length).toBeGreaterThanOrEqual(clearsBeforeClose + 2);
  });
});
