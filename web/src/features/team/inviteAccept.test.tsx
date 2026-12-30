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

function resetHooks() {
  for (const c of hookState.cells) c.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function depsChanged(prev?: unknown[], next?: unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const hooks = {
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
    useCallback: (fn: unknown, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: fn, deps };
      }
      return hookState.cells[idx].value;
    },
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.pendingEffects.push({ idx, fn, deps });
      }
    },
    useSyncExternalStore: <T,>(_sub: unknown, getSnapshot: () => T) => getSnapshot(),
  };
  return {
    ...actual,
    ...hooks,
    default: {
      ...(actual as Record<string, unknown>),
      ...hooks,
    },
  };
});

vi.mock('zustand', () => ({
  create: <T,>(initializer: (set: (partial: Partial<T>) => void, get: () => T) => T) => {
    let state: T;
    const set = (partial: Partial<T>) => {
      state = { ...state, ...partial };
    };
    const get = () => state;
    state = initializer(set, get);
    const useStore = <U,>(selector?: (s: T) => U) => (selector ? selector(state) : (state as unknown as U));
    useStore.getState = get;
    useStore.setState = set;
    return useStore;
  },
}));

vi.mock('react-router-dom', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  useNavigate: () => vi.fn(),
  useParams: () => ({ token: 'mdt_test_token_123' }),
}));

vi.mock('@/plugins/edition', () => ({
  AccessGateModal: () => null,
}));

import { api } from '@/lib/api';
import { useI18nStore, useT } from '@/lib/i18n';
import { InviteAcceptPage } from './InviteAcceptPage';
import { teamApi } from './teamApi';

function renderWithEffects<T>(fn: () => T): T {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const out = fn();
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx].cleanup?.();
    const cleanup = eff.fn();
    hookState.cells[eff.idx] = { value: null, deps: eff.deps, cleanup: cleanup || undefined };
  }
  return out;
}

function collectText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (isValidElement(node)) {
    const el = node as ReactElement<{ children?: ReactNode }>;
    return collectText(el.props.children);
  }
  return '';
}

describe('InviteAcceptPage & useT stability regression', () => {
  beforeEach(() => {
    resetHooks();
    useI18nStore.setState({ locale: 'zh-CN' });
  });

  afterEach(() => {
    resetHooks();
    vi.restoreAllMocks();
  });

  it('keeps useT().pick and useT().t referentially stable across re-renders when locale is unchanged', () => {
    const first = renderWithEffects(() => useT());
    const second = renderWithEffects(() => useT());
    expect(second.pick).toBe(first.pick);
    expect(second.t).toBe(first.t);
  });

  it('verifies invite exactly once and exits loading into preview card without looping', async () => {
    const previewSpy = vi.spyOn(teamApi, 'previewInvite').mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        invite: {
          inviteId: 'tiv_1',
          hostId: 'hst_1',
          hostName: 'MacBook-Pro',
          ownerDisplayName: 'cxltop',
          scopeType: 'workspace',
          scopeId: '__general__',
          scopeName: '通用空间',
          status: 'active',
        },
      },
    });
    vi.spyOn(api, 'checkSession').mockResolvedValue(null);

    const tree1 = renderWithEffects(() => InviteAcceptPage());
    expect(collectText(tree1)).toContain('正在核验邀请链接');

    await new Promise((r) => setTimeout(r, 0));

    const tree2 = renderWithEffects(() => InviteAcceptPage());
    const text2 = collectText(tree2);
    expect(text2).not.toContain('正在核验邀请链接');
    expect(text2).toContain('通用空间');
    expect(text2).toContain('cxltop 邀请你加入协作');
    expect(text2).toContain('登录 / 注册并加入协作');

    // Re-rendering again must NOT re-trigger previewInvite or flip back to loading.
    const tree3 = renderWithEffects(() => InviteAcceptPage());
    expect(collectText(tree3)).toContain('通用空间');
    expect(previewSpy).toHaveBeenCalledTimes(1);
  });

  it('exits loading cleanly with an error banner when previewInvite throws a network error', async () => {
    vi.spyOn(teamApi, 'previewInvite').mockRejectedValue(new Error('Failed to fetch'));
    vi.spyOn(api, 'checkSession').mockResolvedValue(null);

    renderWithEffects(() => InviteAcceptPage());
    await new Promise((r) => setTimeout(r, 0));

    const tree2 = renderWithEffects(() => InviteAcceptPage());
    const text2 = collectText(tree2);
    expect(text2).not.toContain('正在核验邀请链接');
    expect(text2).toContain('网络异常');
  });
});
