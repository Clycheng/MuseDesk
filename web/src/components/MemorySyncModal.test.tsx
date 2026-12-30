import { isValidElement, type ReactElement, type ReactNode } from 'react';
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
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
  };
});

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    createPortal: (node: ReactNode) => node,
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

import { ConfirmDialog } from './ConfirmDialog';
import { MemorySyncActionsPanel } from './MemorySyncActionsPanel';
import { MemorySyncModal } from './MemorySyncModal';
import { MemorySyncVaultCards } from './MemorySyncVaultCards';
import { formatBytes, formatTime } from './memorySyncTypes';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderModal(open: boolean, hostName = 'Mac Mini') {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = MemorySyncModal({ open, onClose: () => {}, hostName });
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
  if (isValidElement(node)) {
    if (typeof node.type === 'function') {
      return collectText((node.type as (props: unknown) => ReactNode)(node.props));
    }
    return collectText((node.props as { children?: ReactNode }).children);
  }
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

describe('MemorySyncModal modular split and sync protocol regression', () => {
  const listeners = new Map<string, Set<(ev: Event) => void>>();

  beforeEach(() => {
    resetHooks();
    sentMessages.length = 0;
    listeners.clear();
    vi.stubGlobal('document', { body: {} });
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (ev: Event) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: Event) => void) => {
        listeners.get(type)?.delete(fn);
      },
    });
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
  });

  const emitEnvelope = (type: string, body: Record<string, unknown>) => {
    const ev = { detail: { type, body } } as unknown as Event;
    for (const fn of listeners.get('musedesk:ws-envelope') ?? []) fn(ev);
  };

  const sampleStatus = {
    hostName: 'Mac Mini',
    hasPassphrase: false,
    autoSync: false,
    lastPushAt: new Date(2026, 11, 30, 14, 30).getTime(),
    inSync: true,
    local: { agents: 3, threads: 5, messages: 42, docs: 2, schedules: 1, memoryItems: 9 },
    cloud: {
      exists: true,
      sourceHost: 'MacBook Pro',
      sizeBytes: 24576,
      updatedAt: new Date(2026, 11, 30, 14, 30).getTime(),
      stats: { agents: 3, threads: 5, messages: 40, docs: 2, schedules: 1, memoryItems: 8 },
    },
  };

  it('formats byte sizes/timestamps, sends sync.status on open, and renders local/cloud stats', () => {
    expect(formatBytes(0)).toBe('0 KB');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB');
    expect(formatTime(undefined)).toBe('—');
    expect(formatTime(new Date(2026, 11, 30, 9, 5).getTime())).toBe('12/30 09:05');

    let tree = renderModal(true);
    expect(sentMessages.filter((m) => m.type === 'sync.status')).toHaveLength(1);

    emitEnvelope('sync.status.result', sampleStatus);
    tree = renderModal(true);

    const vaultEl = findByType<Parameters<typeof MemorySyncVaultCards>[0]>(tree, MemorySyncVaultCards)!;
    const vaultText = collectText(MemorySyncVaultCards(vaultEl.props));
    expect(vaultText).toContain('Mac Mini');
    expect(vaultText).toContain('MacBook Pro');
    expect(vaultText).toContain('24 KB');
    expect(vaultText).toContain('42');
    expect(vaultText).toContain('核心记忆');
  });

  it('blocks empty passphrase for push/pull/auto-sync and handles valid push/pull/auto flows', () => {
    let tree = renderModal(true);
    emitEnvelope('sync.status.result', sampleStatus);
    tree = renderModal(true);

    let actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    // Empty passphrase blocks push, pull, and auto-sync
    actionsEl.props.onPush();
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    expect(actionsEl.props.notice?.kind).toBe('err');
    expect(actionsEl.props.notice?.text).toContain('请先输入一个同步口令');
    expect(sentMessages.filter((m) => m.type === 'sync.push')).toHaveLength(0);

    actionsEl.props.onPull();
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    expect(actionsEl.props.notice?.text).toContain('请输入你在旧电脑设置的同步口令');

    actionsEl.props.onToggleAuto();
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    expect(actionsEl.props.notice?.text).toContain('开启自动加密同步前');
    expect(sentMessages.filter((m) => m.type === 'sync.setAuto')).toHaveLength(0);

    // Enter passphrase and trigger push
    actionsEl.props.onChangePassphrase(' MySecret2026 ');
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    actionsEl.props.onPush();
    expect(
      sentMessages.some((m) => m.type === 'sync.push' && m.body.passphrase === 'MySecret2026' && m.body.savePassphrase === true),
    ).toBe(true);

    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    expect(actionsEl.props.busyAction).toBe('push');
    const busyButtons = findAllByType(MemorySyncActionsPanel(actionsEl.props), 'button');
    expect(busyButtons.find((b) => collectText(b).includes('加密备份到云端'))?.props.disabled).toBe(true);

    // Push success clears passphrase & shows ok notice
    emitEnvelope('sync.push.result', { ok: true, sizeBytes: 12288 });
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    expect(actionsEl.props.busyAction).toBeNull();
    expect(actionsEl.props.passphrase).toBe('');
    expect(actionsEl.props.notice?.kind).toBe('ok');
    expect(actionsEl.props.notice?.text).toContain('12 KB');

    // Pull success & error
    actionsEl.props.onChangePassphrase('MySecret2026');
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    actionsEl.props.onPull();
    expect(sentMessages.some((m) => m.type === 'sync.pull' && m.body.passphrase === 'MySecret2026')).toBe(true);

    emitEnvelope('sync.pull.result', {
      ok: true,
      sourceHost: 'Old Mac',
      report: { agentsMerged: 2, threadsMerged: 4, messagesAdded: 19, docsMerged: 1, memoryItemsMerged: 6, workspacesRemapped: 1 },
    });
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    expect(actionsEl.props.notice?.kind).toBe('ok');
    expect(actionsEl.props.notice?.text).toContain('Old Mac');
    expect(actionsEl.props.notice?.text).toContain('自动重映射 1 个仓库路径');

    // Auto-sync toggle + error feedback
    actionsEl.props.onChangePassphrase('MySecret2026');
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    actionsEl.props.onToggleAuto();
    expect(sentMessages.some((m) => m.type === 'sync.setAuto' && m.body.autoSync === true)).toBe(true);
    emitEnvelope('sync.setAuto.result', { ok: false, error: '自动同步配置失败' });
    tree = renderModal(true);
    actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    expect(actionsEl.props.notice?.kind).toBe('err');
    expect(actionsEl.props.notice?.text).toBe('自动同步配置失败');
  });

  it('confirms cloud vault deletion via ConfirmDialog and renders nothing when closed or without document', () => {
    let tree = renderModal(true);
    emitEnvelope('sync.status.result', sampleStatus);
    tree = renderModal(true);

    const deleteTrigger = findAllByType(tree, 'button').find((b) => collectText(b).includes('清除云端密文'))!;
    (deleteTrigger.props.onClick as () => void)();
    tree = renderModal(true);

    const dialogEl = findByType<{ open: boolean; onConfirm: () => void; onCancel: () => void }>(tree, ConfirmDialog)!;
    expect(dialogEl.props.open).toBe(true);
    dialogEl.props.onConfirm();
    expect(sentMessages.some((m) => m.type === 'sync.deleteCloud')).toBe(true);

    emitEnvelope('sync.deleteCloud.result', { ok: true });
    tree = renderModal(true);
    const actionsEl = findByType<Parameters<typeof MemorySyncActionsPanel>[0]>(tree, MemorySyncActionsPanel)!;
    expect(actionsEl.props.notice?.kind).toBe('ok');
    expect(actionsEl.props.notice?.text).toContain('云端加密密文已彻底删除');

    // Closed state renders empty AnimatePresence children and unregisters listener
    const closedTree = renderModal(false);
    expect(findByType(closedTree, MemorySyncVaultCards)).toBeNull();
    expect(listeners.get('musedesk:ws-envelope')?.size ?? 0).toBe(0);

    // SSR guard: returns null when document is undefined
    vi.stubGlobal('document', undefined);
    expect(renderModal(true)).toBeNull();
  });
});
