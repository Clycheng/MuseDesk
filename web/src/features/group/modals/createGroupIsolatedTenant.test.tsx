import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Host } from '@/types/musedesk';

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

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN',
    t: (k: string) => k,
    pick: (zh: string) => zh,
  }),
}));

import { AutomatedWorkflowTemplateTab } from '@/features/group/modals/AutomatedWorkflowTemplateTab';
import { CreateGroupModal } from '@/features/group/modals/CreateGroupModal';
import { CreateGroupHeaderAndModeTabs } from '@/features/group/modals/CreateGroupModeTabs';
import { hostWS } from '@/lib/ws';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderHooked<T>(fn: () => T): T {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const out = fn();
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx]?.cleanup?.();
    const cleanup = eff.fn();
    hookState.cells[eff.idx] = { value: null, deps: eff.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
  }
  return out;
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

function findByTestId(node: ReactNode, testId: string): AnyEl | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findByTestId(item, testId);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props['data-testid'] === testId) return node as AnyEl;
    return findByTestId(props.children as ReactNode, testId);
  }
  return null;
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node !== 'object') return typeof node === 'string' ? node : '';
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement(node)) return extractText((node.props as { children?: ReactNode }).children);
  return '';
}

const OWNER_CLI_ONLY_HOST: Host = {
  id: 'h_owner_6w',
  name: 'Boss Mac',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  usage: {},
  engines: {
    Claude: { logged: true, installed: true, account: '' },
    Codex: { logged: false, installed: false, account: '' },
    Antigravity: { logged: false, installed: false, account: '' },
  },
  engineCatalog: [{ engine: 'claude', loggedIn: true, installed: true, kind: 'builtin_cli' }],
};

const ISOLATED_NO_API_HOST: Host = {
  ...OWNER_CLI_ONLY_HOST,
  id: 'h_iso_no_api',
  accessRole: 'member',
  accessMode: 'isolated_tenant',
  tenantId: 'ten_6w_1',
};

const ISOLATED_WITH_API_HOST: Host = {
  ...ISOLATED_NO_API_HOST,
  id: 'h_iso_with_api',
  engines: {
    ...OWNER_CLI_ONLY_HOST.engines,
    'api-deepseek': { logged: true, installed: true, account: '', kind: 'api_openai', displayName: 'DeepSeek V3', enabled: true },
  },
  engineCatalog: [
    { engine: 'claude', loggedIn: true, installed: true, kind: 'builtin_cli' },
    { engine: 'api-deepseek', loggedIn: true, installed: true, kind: 'api_openai', displayName: 'DeepSeek V3', enabled: true },
  ],
};

describe('Wave 6W CreateGroupModal isolated_tenant guardrails & workspace badge', () => {
  beforeEach(() => {
    resetHooks();
  });

  afterEach(() => {
    resetHooks();
    vi.restoreAllMocks();
  });

  it('isolated_tenant with only builtin CLI blocks auto-hire, auto-requests engines.list, and hides host onOpenEngines', () => {
    const wsSendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const openEnginesSpy = vi.fn();

    const tree = renderHooked(() =>
      CreateGroupModal({
        open: true,
        onClose: () => {},
        agents: [],
        host: ISOLATED_NO_API_HOST,
        workspaceName: '隔离专属空间',
        wsStatus: 'connected',
        uiMode: 'simple',
        onOpenEngines: openEnginesSpy,
        onCreate: () => true,
      }),
    );

    expect(wsSendSpy).toHaveBeenCalledTimes(1);
    expect(wsSendSpy).toHaveBeenCalledWith('engines.list', '', '', {});

    const tplTab = findByType<{
      missingAutoHireBlocked: boolean;
      isIsolatedTenant?: boolean;
      onOpenEngines?: () => void;
    }>(tree, AutomatedWorkflowTemplateTab);
    expect(tplTab?.props.missingAutoHireBlocked).toBe(true);
    expect(tplTab?.props.isIsolatedTenant).toBe(true);
    expect(tplTab?.props.onOpenEngines).toBeUndefined();

    // Verify AutomatedWorkflowTemplateTab hides Configure Engine button & shows host-owner contact prompt
    const renderedTab = AutomatedWorkflowTemplateTab({
      agents: [],
      selectedTemplateId: 'tpl_content_factory',
      onSelectTemplate: () => {},
      missingAutoHireBlocked: true,
      isIsolatedTenant: true,
      onClose: () => {},
      onOpenEngines: openEnginesSpy,
    });
    const alert = findByTestId(renderedTab, 'workflow-auto-hire-blocked-alert');
    expect(extractText(alert)).toContain('请联系主机拥有者启用代理 API 引擎');
    expect(findByTestId(renderedTab, 'workflow-open-engines-btn')).toBeNull();
  });

  it('isolated_tenant with ready proxy API engine unblocks template auto-hire and skips redundant engines.list', () => {
    const wsSendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);

    const tree = renderHooked(() =>
      CreateGroupModal({
        open: true,
        onClose: () => {},
        agents: [],
        host: ISOLATED_WITH_API_HOST,
        wsStatus: 'connected',
        uiMode: 'simple',
        onOpenEngines: vi.fn(),
        onCreate: () => true,
      }),
    );

    expect(wsSendSpy).not.toHaveBeenCalled();
    const tplTab = findByType<{ missingAutoHireBlocked: boolean; onOpenEngines?: () => void }>(
      tree,
      AutomatedWorkflowTemplateTab,
    );
    expect(tplTab?.props.missingAutoHireBlocked).toBe(false);
    expect(tplTab?.props.onOpenEngines).toBeUndefined();
  });

  it('owner with builtin CLI keeps zero regression and CreateGroupHeaderAndModeTabs renders effective workspace badge', () => {
    const wsSendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const openEnginesSpy = vi.fn();

    const ownerTree = renderHooked(() =>
      CreateGroupModal({
        open: true,
        onClose: () => {},
        agents: [],
        host: OWNER_CLI_ONLY_HOST,
        workspaceName: 'Alpha 项目空间',
        wsStatus: 'connected',
        uiMode: 'simple',
        onOpenEngines: openEnginesSpy,
        onCreate: () => true,
      }),
    );
    expect(wsSendSpy).not.toHaveBeenCalled();
    const tplTab = findByType<{ missingAutoHireBlocked: boolean; isIsolatedTenant?: boolean; onOpenEngines?: () => void }>(
      ownerTree,
      AutomatedWorkflowTemplateTab,
    );
    expect(tplTab?.props.missingAutoHireBlocked).toBe(false);
    expect(tplTab?.props.isIsolatedTenant).toBe(false);
    expect(tplTab?.props.onOpenEngines).toBe(openEnginesSpy);

    const headerNamed = CreateGroupHeaderAndModeTabs({
      groupMode: 'automated',
      isSimple: false,
      workspaceName: 'Alpha 项目空间',
      onSelectMode: () => {},
    });
    expect(extractText(findByTestId(headerNamed, 'create-group-workspace-badge'))).toContain('将创建在：Alpha 项目空间');

    const headerGeneral = CreateGroupHeaderAndModeTabs({
      groupMode: 'free',
      isSimple: false,
      workspaceName: '',
      onSelectMode: () => {},
    });
    expect(extractText(findByTestId(headerGeneral, 'create-group-workspace-badge'))).toContain('将创建在：通用空间');
  });
});
