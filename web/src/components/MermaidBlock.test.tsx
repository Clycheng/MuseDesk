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
    useId: () => 'mmd-test-id',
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

const renderMock = vi.fn();
const exportPngMock = vi.fn();
vi.mock('./mermaidRenderer', async () => {
  const actual = await vi.importActual<typeof import('./mermaidRenderer')>('./mermaidRenderer');
  return {
    ...actual,
    usePrefersDark: () => false,
    renderMermaidSerialized: (...args: unknown[]) => renderMock(...args),
    downloadSvg: vi.fn(),
  };
});

vi.mock('./mermaidExport', async () => {
  const actual = await vi.importActual<typeof import('./mermaidExport')>('./mermaidExport');
  return {
    ...actual,
    exportMermaidSvgToPng: (...args: unknown[]) => exportPngMock(...args),
  };
});

import { MermaidBlock } from './MermaidBlock';
import { MermaidLightbox } from './MermaidLightbox';
import { diagramCache } from './mermaidRenderer';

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
    hookState.cells[eff.idx] = {
      value: null,
      deps: eff.deps,
      cleanup: typeof cleanup === 'function' ? cleanup : undefined,
    };
  }
  return out;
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

function findHtmlProp(node: ReactNode): string | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findHtmlProp(item);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    const html = props.dangerouslySetInnerHTML as { __html?: string } | undefined;
    if (html?.__html) return html.__html;
    return findHtmlProp(props.children as ReactNode);
  }
  return null;
}

describe('MermaidBlock & MermaidLightbox modular split regression', () => {
  const winListeners = new Map<string, Set<(ev: Event) => void>>();

  beforeEach(() => {
    resetHooks();
    diagramCache.clear();
    renderMock.mockReset();
    exportPngMock.mockReset();
    winListeners.clear();
    vi.useFakeTimers();
    vi.stubGlobal('document', { body: {} });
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
  });

  afterEach(() => {
    resetHooks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows streaming placeholder without triggering Mermaid render', () => {
    const tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;', streaming: true }));
    expect(collectText(tree)).toContain('生成中…');
    expect(collectText(tree)).toContain('graph TD; A-->B;');
    vi.advanceTimersByTime(100);
    expect(renderMock).not.toHaveBeenCalled();
  });

  it('renders SVG after debounce, toggles source code mode, and opens/closes MermaidLightbox on Escape', async () => {
    renderMock.mockResolvedValue({ svg: '<svg><g>OK</g></svg>', width: 320, height: 180 });

    let tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    expect(collectText(tree)).toContain('正在渲染图表…');

    vi.advanceTimersByTime(60);
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    expect(findHtmlProp(tree)).toBe('<svg><g>OK</g></svg>');

    // Toggle to source code mode and back to diagram
    const buttons = findAllByType(tree, 'button');
    const byText = (s: string) => buttons.find((b) => collectText(b).includes(s))!;
    (byText('源码').props.onClick as () => void)();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    expect(findHtmlProp(tree)).toBeNull();
    expect(collectText(tree)).toContain('graph TD; A-->B;');

    (findAllByType(tree, 'button').find((b) => collectText(b).includes('图表'))!.props.onClick as () => void)();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    expect(findHtmlProp(tree)).toBe('<svg><g>OK</g></svg>');

    // Open Lightbox
    const expandBtn = findAllByType(tree, 'button').find((b) => collectText(b).includes('放大'))!;
    (expandBtn.props.onClick as () => void)();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    const lightboxEl = findByType<Parameters<typeof MermaidLightbox>[0]>(tree, MermaidLightbox);
    expect(lightboxEl).not.toBeNull();
    expect(typeof lightboxEl?.props.onDownloadPng).toBe('function');
    expect(lightboxEl?.props.pngStatus).toBe('idle');

    // Render Lightbox independently and verify PNG button, Escape calls onClose + SSR guard
    resetHooks();
    const onClose = vi.fn();
    const onDownloadPng = vi.fn();
    const lbTree = renderHooked(() => MermaidLightbox({ svg: '<svg/>', width: 300, onClose, onDownload: vi.fn(), onDownloadPng, pngStatus: 'idle' }));
    const lbPngBtn = findAllByType(lbTree, 'button').find((b) => b.props['data-mermaid-action'] === 'lightbox-download-png');
    expect(lbPngBtn).toBeTruthy();
    (lbPngBtn!.props.onClick as () => void)();
    expect(onDownloadPng).toHaveBeenCalledTimes(1);
    const stopPropagation = vi.fn();
    for (const fn of winListeners.get('keydown') ?? []) fn({ key: 'Escape', stopPropagation } as unknown as Event);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    resetHooks();
    vi.stubGlobal('document', undefined);
    expect(renderHooked(() => MermaidLightbox({ svg: '<svg/>', width: 300, onClose: vi.fn(), onDownload: vi.fn() }))).toBeNull();
  });

  it('copies source, clears pending copy timer on re-click/unmount, and falls back to source on render error', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    renderMock.mockRejectedValue(new Error('Syntax error in text\nline 2'));

    let tree = renderHooked(() => MermaidBlock({ code: 'graph INVALID' }));
    const copyBtn = findAllByType(tree, 'button').find((b) => b.props['data-mermaid-action'] === 'copy')!;
    (copyBtn.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith('graph INVALID');

    tree = renderHooked(() => MermaidBlock({ code: 'graph INVALID' }));
    expect(collectText(tree)).toContain('已复制');

    // Second click clears prior timeout
    (findAllByType(tree, 'button').find((b) => b.props['data-mermaid-action'] === 'copy')!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    const clearsAfterReclick = clearSpy.mock.calls.length;
    expect(clearsAfterReclick).toBeGreaterThanOrEqual(1);

    // Advance 60ms so debounced render rejects and shows error banner + fallback source
    vi.advanceTimersByTime(60);
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph INVALID' }));
    expect(collectText(tree)).toContain('图表语法解析失败，已展示源码：Syntax error in text');
    expect(collectText(tree)).toContain('graph INVALID');

    // Unmount clears the active copy timer cleanly
    const clearsBeforeUnmount = clearSpy.mock.calls.length;
    resetHooks();
    expect(clearSpy.mock.calls.length).toBeGreaterThan(clearsBeforeUnmount);
  });

  it('handles copy failure honestly, prevents unmount timer leaks, and exports 2x PNG with success/failure banners', async () => {
    renderMock.mockResolvedValue({ svg: '<svg viewBox="0 0 320 180"><g/></svg>', width: 320, height: 180 });
    const failWrite = vi.fn().mockRejectedValue(new Error('denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText: failWrite } });

    let tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    vi.advanceTimersByTime(60);
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));

    // Copy failure never shows 已复制 and renders inline guidance
    (findAllByType(tree, 'button').find((b) => b.props['data-mermaid-action'] === 'copy')!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    expect(collectText(tree)).toContain('复制失败');
    expect(collectText(tree)).not.toContain('已复制');
    expect(collectText(tree)).toContain('剪贴板不可用，请手动选中源码复制');
    vi.advanceTimersByTime(3000);
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    expect(collectText(tree)).not.toContain('剪贴板不可用');

    // PNG export success then failure guidance
    exportPngMock.mockResolvedValueOnce(true);
    (findAllByType(tree, 'button').find((b) => b.props['data-mermaid-action'] === 'download-png')!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    expect(collectText(tree)).toContain('已导出');
    vi.advanceTimersByTime(1500);

    exportPngMock.mockResolvedValueOnce(false);
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    (findAllByType(tree, 'button').find((b) => b.props['data-mermaid-action'] === 'download-png')!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; A-->B;' }));
    expect(collectText(tree)).toContain('导出失败');
    expect(collectText(tree)).toContain('PNG 导出失败，请改用「下载 SVG」');

    // Unmounting while in-flight copy resolves schedules zero stray timers
    resetHooks();
    let resolveCopy!: () => void;
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(() => new Promise<void>((r) => { resolveCopy = r; })) } });
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; X-->Y;', streaming: true }));
    const setSpy = vi.spyOn(window, 'setTimeout');
    (findAllByType(tree, 'button').find((b) => b.props['data-mermaid-action'] === 'copy')!.props.onClick as () => void)();
    resetHooks();
    resolveCopy();
    await Promise.resolve();
    await Promise.resolve();
    expect(setSpy).not.toHaveBeenCalled();
  });

  it('clears prior pngTimerRef before re-entering exporting within the 1500ms reset window', async () => {
    renderMock.mockResolvedValue({ svg: '<svg viewBox="0 0 320 180"><g/></svg>', width: 320, height: 180 });
    let tree = renderHooked(() => MermaidBlock({ code: 'graph TD; P-->Q;' }));
    vi.advanceTimersByTime(60);
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; P-->Q;' }));

    // First export resolves -> enters done and schedules 1500ms reset timer
    exportPngMock.mockResolvedValueOnce(true);
    (findAllByType(tree, 'button').find((b) => b.props['data-mermaid-action'] === 'download-png')!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; P-->Q;' }));
    expect(collectText(tree)).toContain('已导出');

    // Second export starts inside the 1500ms window and stays pending while 1500ms elapses
    let resolveSecond!: (ok: boolean) => void;
    exportPngMock.mockImplementationOnce(() => new Promise<boolean>((r) => { resolveSecond = r; }));
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    (findAllByType(tree, 'button').find((b) => b.props['data-mermaid-action'] === 'download-png')!.props.onClick as () => void)();
    expect(clearSpy).toHaveBeenCalled();

    // Old 1500ms timer was cleared so status stays 'exporting' instead of prematurely flipping to 'idle'
    vi.advanceTimersByTime(1500);
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; P-->Q;' }));
    expect(collectText(tree)).toContain('导出中…');

    resolveSecond(true);
    await Promise.resolve();
    await Promise.resolve();
    tree = renderHooked(() => MermaidBlock({ code: 'graph TD; P-->Q;' }));
    expect(collectText(tree)).toContain('已导出');
  });
});
