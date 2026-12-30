import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstallPlatform } from '@/lib/installPlatform';
import type { User } from '@/types/musedesk';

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
    useCallback: <T,>(fn: T, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: fn, deps };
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
    locale: 'zh-CN' as const,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

const createPairCodeMock = vi.fn();
const listHostsMock = vi.fn();
vi.mock('@/lib/api', () => ({
  api: {
    createPairCode: () => createPairCodeMock(),
    listHosts: () => listHostsMock(),
  },
}));

const copyMock = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
vi.mock('@/lib/contact', () => ({
  copyTextWithFallback: (...args: unknown[]) => copyMock(...(args as [])),
}));

vi.mock('@/lib/installPlatform', async () => {
  const actual = await vi.importActual<typeof import('@/lib/installPlatform')>('@/lib/installPlatform');
  return { ...actual, detectDefaultInstallPlatform: () => 'macos' as InstallPlatform };
});

import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import { OnboardingGuide, type OnboardingGuideProps } from './OnboardingGuide';
import {
  OnboardingFollowupSteps,
  OnboardingGuideHeader,
  OnboardingPairFooter,
  OnboardingStepOneHeader,
  OnboardingUpgradeNotice,
} from './OnboardingGuideSteps';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderOnce(props: OnboardingGuideProps) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = OnboardingGuide(props);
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

function expandKnown(node: ReactNode): ReactNode {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expandKnown);
  if (isValidElement(node)) {
    if (node.type === OnboardingGuideHeader) {
      return expandKnown(OnboardingGuideHeader(node.props as Parameters<typeof OnboardingGuideHeader>[0]));
    }
    if (node.type === OnboardingStepOneHeader) {
      return expandKnown(OnboardingStepOneHeader(node.props as Parameters<typeof OnboardingStepOneHeader>[0]));
    }
    if (node.type === OnboardingPairFooter) {
      return expandKnown(OnboardingPairFooter(node.props as Parameters<typeof OnboardingPairFooter>[0]));
    }
    if (node.type === OnboardingUpgradeNotice) {
      return expandKnown(OnboardingUpgradeNotice(node.props as Parameters<typeof OnboardingUpgradeNotice>[0]));
    }
    if (node.type === OnboardingFollowupSteps) {
      return expandKnown(OnboardingFollowupSteps(node.props as Parameters<typeof OnboardingFollowupSteps>[0]));
    }
    const props = node.props as { children?: ReactNode };
    if (props.children !== undefined) {
      return { ...node, props: { ...props, children: expandKnown(props.children) } };
    }
  }
  return node;
}

function collectText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (isValidElement(node)) return collectText((node.props as { children?: ReactNode }).children);
  return '';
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

function findAllButtons(node: ReactNode, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAllButtons(item, out);
    return out;
  }
  if (isValidElement(node)) {
    if (node.type === 'button') out.push(node as AnyEl);
    findAllButtons((node.props as { children?: ReactNode }).children, out);
  }
  return out;
}

const SAMPLE_USER: User = { id: 'u1', email: 'alice@example.com', displayName: 'Alice' };

const PAIR_OK = {
  ok: true,
  data: {
    code: 'PAIR-7788',
    expiresAt: Date.now() + 600_000,
    command: 'curl -fsSL https://musedesk.cc/install.sh | sh -s -- --code PAIR-7788',
    windowsCommand: 'irm https://musedesk.cc/install.ps1 | iex; musedesk-node pair PAIR-7788',
  },
};

describe('OnboardingGuide', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHooks();
    createPairCodeMock.mockReset().mockResolvedValue(PAIR_OK);
    listHostsMock.mockReset().mockResolvedValue({ ok: true, data: { hosts: [] } });
    copyMock.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    resetHooks();
    vi.useRealTimers();
  });

  it('handles pair code failure retry, platform switching, 6/6 data-testids, and simple/geek upgrade notice', async () => {
    createPairCodeMock.mockResolvedValueOnce({ ok: false, data: { message: '网络异常' } });
    const props: OnboardingGuideProps = { user: SAMPLE_USER, uiMode: 'geek', onHostDetected: vi.fn().mockResolvedValue(undefined) };

    renderOnce(props);
    await Promise.resolve();
    let tree = expandKnown(renderOnce(props));
    expect(collectText(tree)).toContain('网络异常');

    // Retry succeeds
    const retryBtn = findAllButtons(tree).find((b) => collectText(b) === '重试');
    expect(retryBtn).toBeDefined();
    await (retryBtn?.props.onClick as () => Promise<void>)();
    tree = expandKnown(renderOnce(props));

    expect(findByTestId(tree, 'onboarding-pair-card')).not.toBeNull();
    const codeEl = findByTestId(tree, 'install-command-code');
    expect(codeEl?.props['data-platform']).toBe('macos');
    expect(collectText(findByTestId(tree, 'install-command-prompt'))).toBe('$ ');
    expect(findByTestId(tree, 'install-windows-hint')).toBeNull();
    expect(collectText(findByTestId(tree, 'onboarding-upgrade-notice'))).toContain('musedesk-node upgrade');

    // Switch to Windows -> PS> prompt & install-windows-hint
    const tabs = findByType<{ onChange: (p: InstallPlatform) => void }>(tree, InstallPlatformTabs);
    tabs?.props.onChange('windows');
    tree = expandKnown(renderOnce({ ...props, uiMode: 'simple' }));
    expect(findByTestId(tree, 'install-command-code')?.props['data-platform']).toBe('windows');
    expect(collectText(findByTestId(tree, 'install-command-prompt'))).toBe('PS> ');
    expect(findByTestId(tree, 'install-windows-hint')).not.toBeNull();
    expect(collectText(findByTestId(tree, 'onboarding-upgrade-notice'))).toContain('电脑详情点「一键升级」');
    expect(collectText(findByTestId(tree, 'onboarding-upgrade-notice'))).not.toContain('musedesk-node upgrade');
  });

  it('copies command, handles fallback warning, and cleans copyTimerRef on unmount', async () => {
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const props: OnboardingGuideProps = { user: SAMPLE_USER, onHostDetected: vi.fn().mockResolvedValue(undefined) };

    renderOnce(props);
    await Promise.resolve();
    let tree = expandKnown(renderOnce(props));

    await (findByTestId(tree, 'install-command-copy')?.props.onClick as () => Promise<void>)();
    tree = expandKnown(renderOnce(props));
    expect(collectText(findByTestId(tree, 'install-command-copy'))).toContain('已复制');

    vi.advanceTimersByTime(1600);
    tree = expandKnown(renderOnce(props));
    expect(collectText(findByTestId(tree, 'install-command-copy'))).toContain('复制');

    // Copy again then unmount clears pending copyTimerRef
    await (findByTestId(tree, 'install-command-copy')?.props.onClick as () => Promise<void>)();
    resetHooks();
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Copy failure shows fallback message
    renderOnce(props);
    await Promise.resolve();
    tree = expandKnown(renderOnce(props));
    copyMock.mockResolvedValueOnce(false);
    await (findByTestId(tree, 'install-command-copy')?.props.onClick as () => Promise<void>)();
    tree = expandKnown(renderOnce(props));
    expect(collectText(tree)).toContain('当前浏览器限制自动复制，请手动选中上方命令复制。');
  });

  it('polls hosts every 2s with re-entrancy lock, stops interval and invokes onHostDetected when host arrives', async () => {
    const onHostDetected = vi.fn().mockResolvedValue(undefined);
    const props: OnboardingGuideProps = { user: SAMPLE_USER, onHostDetected };

    renderOnce(props);
    await Promise.resolve();
    renderOnce(props); // activates interval effect now that pair is populated

    // Tick 1 (1000ms): countdown only, no listHosts
    await vi.advanceTimersByTimeAsync(1000);
    expect(listHostsMock).toHaveBeenCalledTimes(0);

    // Tick 2 (2000ms): polls listHosts -> empty
    await vi.advanceTimersByTimeAsync(1000);
    expect(listHostsMock).toHaveBeenCalledTimes(1);
    expect(onHostDetected).not.toHaveBeenCalled();

    // Tick 4 (4000ms): host detected -> clears interval & calls onHostDetected once
    listHostsMock.mockResolvedValueOnce({ ok: true, data: { hosts: [{ id: 'h-1' }] } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(listHostsMock).toHaveBeenCalledTimes(2);
    expect(onHostDetected).toHaveBeenCalledTimes(1);

    // Further ticks do NOT poll again because interval was cleared
    await vi.advanceTimersByTimeAsync(6000);
    expect(listHostsMock).toHaveBeenCalledTimes(2);
  });
});
