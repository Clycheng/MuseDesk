import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, Skill } from '@/types/musedesk';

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

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    createPortal: (node: ReactNode) => node,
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

const downloadPngMock = vi.fn().mockResolvedValue(undefined);
const renderSvgMock = vi.fn((draft: { name: string }) => `<svg data-name="${draft.name}"></svg>`);

vi.mock('@/lib/employeeCardCanvas', () => ({
  downloadEmployeeCardPng: (...args: unknown[]) => downloadPngMock(...args),
  renderEmployeeCardSvg: (draft: { name: string }) => renderSvgMock(draft),
}));

import { ShareEmployeeCodePanel, type ShareEmployeeCodePanelProps } from './ShareEmployeeCodePanel';
import { ShareEmployeeModal, type ShareEmployeeModalProps } from './ShareEmployeeModal';
import { ShareEmployeeRiskAndEditor, type ShareEmployeeRiskAndEditorProps } from './ShareEmployeeRiskAndEditor';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderOnce(props: ShareEmployeeModalProps) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = ShareEmployeeModal(props);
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

function renderSettled(props: ShareEmployeeModalProps) {
  renderOnce(props);
  return renderOnce(props);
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

function renderCodePanel(tree: ReactNode) {
  const el = findByType<ShareEmployeeCodePanelProps>(tree, ShareEmployeeCodePanel);
  expect(el).not.toBeNull();
  return ShareEmployeeCodePanel(el!.props);
}

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'agent-1',
    rawId: 'agent-1',
    hostId: 'host-1',
    name: '产品架构师',
    role: '产品顾问',
    engine: 'Codex',
    grad: 2,
    workspace: '/Users/alice/work',
    status: 'idle',
    profile: {
      summary: '专注清晰拆解需求与验收标准',
      instructions: '先给结论，再列验收点。',
      strengths: ['需求拆解'],
      examplePrompts: ['帮我写一页 PRD'],
      skillRefs: [
        { id: 'prd-spec-writer', source: 'official' },
        { id: 'my-private-tool', source: 'private' },
      ],
    },
    ...overrides,
  };
}

interface FakeDocument {
  body: { appendChild: ReturnType<typeof vi.fn>; removeChild: ReturnType<typeof vi.fn> };
  listeners: Map<string, Set<(e: KeyboardEvent) => void>>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  createElement: ReturnType<typeof vi.fn>;
  execCommand: ReturnType<typeof vi.fn>;
}

function installFakeDom(execCopyResult = true): FakeDocument {
  const listeners = new Map<string, Set<(e: KeyboardEvent) => void>>();
  const doc: FakeDocument = {
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
    listeners,
    addEventListener: vi.fn((evt: string, fn: (e: KeyboardEvent) => void) => {
      if (!listeners.has(evt)) listeners.set(evt, new Set());
      listeners.get(evt)?.add(fn);
    }),
    removeEventListener: vi.fn((evt: string, fn: (e: KeyboardEvent) => void) => {
      listeners.get(evt)?.delete(fn);
    }),
    createElement: vi.fn(() => ({ value: '', style: { position: '', opacity: '' }, select: vi.fn() })),
    execCommand: vi.fn(() => execCopyResult),
  };
  vi.stubGlobal('document', doc);
  return doc;
}

describe('ShareEmployeeModal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHooks();
    downloadPngMock.mockClear();
    renderSvgMock.mockClear();
    installFakeDom(true);
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('returns null when closed, agent is null, or document is undefined', () => {
    const agent = makeAgent();
    expect(renderSettled({ open: false, onClose: vi.fn(), agent })).toBeNull();
    resetHooks();
    expect(renderSettled({ open: true, onClose: vi.fn(), agent: null })).toBeNull();
    resetHooks();
    vi.stubGlobal('document', undefined);
    expect(renderSettled({ open: true, onClose: vi.fn(), agent })).toBeNull();
  });

  it('blocks copy & PNG export on sensitive key/path until clicking redact-all', () => {
    const riskyAgent = makeAgent({
      id: 'agent-risky',
      profile: {
        summary: '使用令牌 sk-proj-1234567890abcdef1234567890',
        instructions: '读取 /Users/alice/secrets/prod.env 后汇报',
        strengths: ['排障'],
        examplePrompts: [],
        skillRefs: [],
      },
    });
    const props: ShareEmployeeModalProps = { open: true, onClose: vi.fn(), agent: riskyAgent };

    let tree = renderSettled(props);
    expect(findByTestId(tree, 'share-employee-modal')).not.toBeNull();
    expect(findByTestId(renderCodePanel(tree), 'share-copy-code-btn')?.props.disabled).toBe(true);
    expect(findByTestId(tree, 'share-download-png-btn')?.props.disabled).toBe(true);

    const riskEl = findByType<ShareEmployeeRiskAndEditorProps>(tree, ShareEmployeeRiskAndEditor);
    expect(riskEl).not.toBeNull();
    expect(riskEl?.props.hasRisks).toBe(true);
    expect(riskEl?.props.findings.length).toBeGreaterThanOrEqual(2);

    const riskRendered = ShareEmployeeRiskAndEditor(riskEl!.props);
    const redactBtn = findByTestId(riskRendered, 'share-redact-all-btn');
    expect(redactBtn).not.toBeNull();
    (redactBtn?.props.onClick as () => void)();

    tree = renderOnce(props);
    const riskElAfter = findByType<ShareEmployeeRiskAndEditorProps>(tree, ShareEmployeeRiskAndEditor);
    expect(riskElAfter?.props.hasRisks).toBe(false);
    const passRendered = ShareEmployeeRiskAndEditor(riskElAfter!.props);
    expect(findByTestId(passRendered, 'share-security-pass')).not.toBeNull();
    expect(findByTestId(renderCodePanel(tree), 'share-copy-code-btn')?.props.disabled).toBe(false);
    expect(findByTestId(tree, 'share-download-png-btn')?.props.disabled).toBe(false);
  });

  it('copies share code and clears copiedTimerRef on re-click, close, and unmount', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const agent = makeAgent();
    const officialSkills: Skill[] = [
      { name: 'prd-spec-writer', description: 'PRD', source: 'official', enabled: true },
    ];
    const props: ShareEmployeeModalProps = { open: true, onClose: vi.fn(), agent, officialSkills };

    let tree = renderSettled(props);
    expect(collectText(tree)).toContain('已自动跳过 1 项本机私有或专属技能');

    await (findByTestId(renderCodePanel(tree), 'share-copy-code-btn')?.props.onClick as () => Promise<void>)();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toMatch(/^MUSEDESK-EMP-V1:/);

    tree = renderOnce(props);
    expect(collectText(findByTestId(renderCodePanel(tree), 'share-copy-code-btn'))).toContain('已复制口令');

    // Re-click clears previous timer before scheduling a fresh 2000ms timer
    await (findByTestId(renderCodePanel(tree), 'share-copy-code-btn')?.props.onClick as () => Promise<void>)();
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Closing modal clears pending copied timer and resets copied state
    renderOnce({ ...props, open: false });
    expect(clearSpy).toHaveBeenCalledTimes(2);

    // Re-open, copy again, then verify unmount clears timer
    tree = renderSettled(props);
    await (findByTestId(renderCodePanel(tree), 'share-copy-code-btn')?.props.onClick as () => Promise<void>)();
    resetHooks();
    expect(clearSpy).toHaveBeenCalledTimes(3);

    // Also verify natural 2000ms expiration resets label
    tree = renderSettled(props);
    await (findByTestId(renderCodePanel(tree), 'share-copy-code-btn')?.props.onClick as () => Promise<void>)();
    tree = renderOnce(props);
    expect(collectText(findByTestId(renderCodePanel(tree), 'share-copy-code-btn'))).toContain('已复制口令');
    vi.advanceTimersByTime(2000);
    tree = renderOnce(props);
    expect(collectText(findByTestId(renderCodePanel(tree), 'share-copy-code-btn'))).toContain('复制分享口令');
  });

  it('falls back to textarea execCommand and shows fallback warning when both copy methods fail', async () => {
    const docOk = installFakeDom(true);
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    const props: ShareEmployeeModalProps = { open: true, onClose: vi.fn(), agent: makeAgent() };

    let tree = renderSettled(props);
    await (findByTestId(renderCodePanel(tree), 'share-copy-code-btn')?.props.onClick as () => Promise<void>)();
    expect(docOk.execCommand).toHaveBeenCalledWith('copy');
    expect(docOk.body.appendChild).toHaveBeenCalledTimes(1);
    expect(docOk.body.removeChild).toHaveBeenCalledTimes(1);
    tree = renderOnce(props);
    expect(collectText(findByTestId(renderCodePanel(tree), 'share-copy-code-btn'))).toContain('已复制口令');

    resetHooks();
    const docFail = installFakeDom(false);
    tree = renderSettled(props);
    await (findByTestId(renderCodePanel(tree), 'share-copy-code-btn')?.props.onClick as () => Promise<void>)();
    expect(docFail.body.removeChild).toHaveBeenCalledTimes(1);
    tree = renderOnce(props);
    expect(collectText(renderCodePanel(tree))).toContain('自动复制受限，请直接全选上方口令手动复制。');
  });

  it('exports PNG via downloadEmployeeCardPng and closes on Escape key', async () => {
    const doc = installFakeDom(true);
    const onClose = vi.fn();
    const agent = makeAgent({ name: '研发顾问' });
    const props: ShareEmployeeModalProps = { open: true, onClose, agent };

    const tree = renderSettled(props);
    const pngBtn = findByTestId(tree, 'share-download-png-btn');
    await (pngBtn?.props.onClick as () => Promise<void>)();
    expect(downloadPngMock).toHaveBeenCalledTimes(1);
    expect(downloadPngMock).toHaveBeenCalledWith('<svg data-name="研发顾问"></svg>', '研发顾问');

    const keyListeners = Array.from(doc.listeners.get('keydown') ?? []);
    expect(keyListeners.length).toBe(1);
    keyListeners[0]?.({ key: 'Escape' } as KeyboardEvent);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
