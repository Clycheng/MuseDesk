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

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN',
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

import { MarkdownBody } from '@/components/MarkdownBody';
import { MarkdownTableBlock } from '@/components/MarkdownTableBlock';
import { MermaidBlock } from '@/components/MermaidBlock';
import { CodeBlock } from '@/components/markdownInlineRenderer';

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

function findActionButton(node: ReactNode, action: string): AnyEl | undefined {
  return findAllByType(node, 'button').find((b) => b.props['data-codeblock-action'] === action);
}

function findTableActionButton(node: ReactNode, action: string): AnyEl | undefined {
  return findAllByType(node, 'button').find((b) => b.props['data-table-action'] === action);
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('MarkdownBody modular split & interactive callbacks', () => {
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;
  const originalDocument = globalThis.document;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    resetHooks();
    vi.useFakeTimers();
    Object.defineProperty(globalThis, 'window', {
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
      configurable: true,
    });
  });

  afterEach(() => {
    resetHooks();
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true });
    Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true });
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('copies CodeBlock text reliably, resets after 1500ms, handles failure, and clears pending timer on unmount', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });

    let tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const ok = true;' }));
    const copyBtn = findActionButton(tree, 'copy')!;
    expect(collectText(copyBtn)).toContain('复制');
    expect(collectText(tree)).toContain('1 行');

    (copyBtn.props.onClick as () => void)();
    await flushMicrotasks();
    expect(writeText).toHaveBeenCalledWith('const ok = true;');
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const ok = true;' }));
    expect(collectText(findActionButton(tree, 'copy'))).toContain('已复制');

    // Rapid second click clears prior timeout before scheduling a new one
    (findActionButton(tree, 'copy')!.props.onClick as () => void)();
    await flushMicrotasks();
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Unmount clears the active timeout cleanly (no leak)
    resetHooks();
    expect(clearSpy).toHaveBeenCalledTimes(2);

    // Separate mount verifies 1500ms auto-reset
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const x = 1;' }));
    (findActionButton(tree, 'copy')!.props.onClick as () => void)();
    await flushMicrotasks();
    vi.advanceTimersByTime(1500);
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const x = 1;' }));
    expect(collectText(findActionButton(tree, 'copy'))).toContain('复制');

    // Clipboard failure never lies "已复制" and renders role="status" guidance
    resetHooks();
    const failWrite = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: failWrite } }, configurable: true });
    tree = renderHooked(() => CodeBlock({ lang: 'bash', code: 'echo hi' }));
    (findActionButton(tree, 'copy')!.props.onClick as () => void)();
    await flushMicrotasks();
    tree = renderHooked(() => CodeBlock({ lang: 'bash', code: 'echo hi' }));
    expect(collectText(findActionButton(tree, 'copy'))).toContain('复制失败');
    expect(collectText(findActionButton(tree, 'copy'))).not.toContain('已复制');
    expect(collectText(tree)).toContain('剪贴板不可用，请手动选中代码复制');
    vi.advanceTimersByTime(3000);
    tree = renderHooked(() => CodeBlock({ lang: 'bash', code: 'echo hi' }));
    expect(collectText(findActionButton(tree, 'copy'))).toContain('复制');

    // Unmounting while clipboard promise is still in flight does not schedule a stray timeout
    resetHooks();
    const setSpy = vi.spyOn(window, 'setTimeout');
    let resolveDeferred!: () => void;
    const deferredWrite = vi.fn(() => new Promise<void>((r) => { resolveDeferred = r; }));
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: deferredWrite } }, configurable: true });
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const y = 2;' }));
    (findActionButton(tree, 'copy')!.props.onClick as () => void)();
    resetHooks();
    resolveDeferred();
    await flushMicrotasks();
    expect(setSpy).not.toHaveBeenCalled();
  });

  it('toggles line wrap, collapses >24 non-streaming lines while copying full code, and skips collapse while streaming', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });
    const longCode = Array.from({ length: 30 }, (_, i) => `const line_${i + 1} = ${i + 1};`).join('\n');

    let tree = renderHooked(() => CodeBlock({ lang: 'ts', code: longCode }));
    const wrapBtn = findActionButton(tree, 'wrap')!;
    expect(wrapBtn.props['aria-pressed']).toBe(false);
    expect(collectText(wrapBtn)).toContain('自动换行');
    expect(String(findAllByType(tree, 'pre')[0].props.className)).toContain('whitespace-pre');

    // Toggle wrap ON
    (wrapBtn.props.onClick as () => void)();
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: longCode }));
    expect(findActionButton(tree, 'wrap')?.props['aria-pressed']).toBe(true);
    expect(collectText(findActionButton(tree, 'wrap'))).toContain('取消换行');
    expect(String(findAllByType(tree, 'pre')[0].props.className)).toContain('whitespace-pre-wrap');

    // Collapsed by default to 16 lines, yet copy still writes full 30-line code
    expect(collectText(findAllByType(tree, 'code')[0])).toContain('line_16');
    expect(collectText(findAllByType(tree, 'code')[0])).not.toContain('line_30');
    const toggleBtn = findActionButton(tree, 'toggle-expand')!;
    expect(toggleBtn.props['aria-expanded']).toBe(false);
    expect(collectText(toggleBtn)).toContain('展开全部（30 行）');

    (findActionButton(tree, 'copy')!.props.onClick as () => void)();
    await flushMicrotasks();
    expect(writeText).toHaveBeenCalledWith(longCode);

    // Expanding shows full 30 lines and switches label to 收起代码
    (toggleBtn.props.onClick as () => void)();
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: longCode }));
    expect(collectText(findAllByType(tree, 'code')[0])).toContain('line_30');
    expect(findActionButton(tree, 'toggle-expand')?.props['aria-expanded']).toBe(true);
    expect(collectText(findActionButton(tree, 'toggle-expand'))).toContain('收起代码');

    // Streaming code block never collapses and MarkdownBody propagates streaming=true for unclosed fences
    resetHooks();
    const streamingTree = renderHooked(() => CodeBlock({ lang: 'ts', code: longCode, streaming: true }));
    expect(findActionButton(streamingTree, 'toggle-expand')).toBeUndefined();
    expect(collectText(findAllByType(streamingTree, 'code')[0])).toContain('line_30');

    const unclosedMd = `\`\`\`ts\n${longCode}`;
    const bodyTree = MarkdownBody({ text: unclosedMd });
    const cbEl = findByType<{ lang: string; code: string; streaming?: boolean }>(bodyTree, CodeBlock);
    expect(cbEl?.props.streaming).toBe(true);
  });

  it('fires callbacks for file:// images, file:// docs, safe relative .md links, and renders external noopener links', () => {
    const onOpenLocalImage = vi.fn();
    const onOpenLocalFile = vi.fn();
    const md = [
      '看截图 [shot.png](file:///tmp/shot.png) 与源码 [main.go](file:///tmp/main.go)。',
      '阅读 [设计稿](../specs/plan.md) 和 [官网](https://musedesk.cc)。',
    ].join('\n');

    const tree = MarkdownBody({
      text: md,
      currentFilePath: '/repo/docs/readme.md',
      workspaceRoot: '/repo',
      onOpenLocalImage,
      onOpenLocalFile,
    });

    const buttons = findAllByType(tree, 'button');
    expect(buttons).toHaveLength(3);
    (buttons[0].props.onClick as () => void)();
    (buttons[1].props.onClick as () => void)();
    (buttons[2].props.onClick as () => void)();

    expect(onOpenLocalImage).toHaveBeenCalledWith('/tmp/shot.png');
    expect(onOpenLocalFile).toHaveBeenNthCalledWith(1, '/tmp/main.go');
    expect(onOpenLocalFile).toHaveBeenNthCalledWith(2, '/repo/specs/plan.md');

    const links = findAllByType(tree, 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('https://musedesk.cc');
    expect(links[0].props.target).toBe('_blank');
    expect(links[0].props.rel).toBe('noopener noreferrer');
  });

  it('renders MermaidBlock, task lists, warning banners, and MarkdownTableBlock with alignments', () => {
    const md = [
      '```mermaid',
      'graph TD; A-->B;',
      '```',
      '',
      '- [x] 已完成',
      '- [ ] 待办',
      '',
      '| 名称 | 数量 | 状态 |',
      '| :--- | :---: | ---: |',
      '| 任务A | 3 | OK |',
      '',
      '⚠ 注意边界条件',
    ].join('\n');

    const tree = MarkdownBody({ text: md, variant: 'document' });
    const mermaidEl = findByType<{ code: string; streaming?: boolean }>(tree, MermaidBlock);
    expect(mermaidEl).not.toBeNull();
    expect(mermaidEl?.props.code).toContain('graph TD; A-->B;');

    const tableEl = findByType<Parameters<typeof MarkdownTableBlock>[0]>(tree, MarkdownTableBlock)!;
    expect(tableEl).not.toBeNull();
    expect(tableEl.props.aligns).toEqual(['left', 'center', 'right']);
    resetHooks();
    const tableRendered = renderHooked(() => MarkdownTableBlock(tableEl.props));
    const ths = findAllByType(tableRendered, 'th');
    expect(String(ths[0].props.className)).toContain('text-left');
    expect(String(ths[1].props.className)).toContain('text-center');
    expect(String(ths[2].props.className)).toContain('text-right');
    expect(collectText(tableRendered)).toContain('1 行 × 3 列');
    expect(collectText(findTableActionButton(tableRendered, 'copy'))).toContain('复制表格');
    expect(collectText(findTableActionButton(tableRendered, 'download-csv'))).toContain('下载 CSV');

    const text = collectText(tree);
    expect(text).toContain('已完成');
    expect(text).toContain('待办');
    expect(text).toContain('⚠ 注意边界条件');
  });

  it('supports MarkdownTableBlock TSV copy, safe CSV download, failure guidance, and unmount cleanup', async () => {
    const props: Parameters<typeof MarkdownTableBlock>[0] = {
      tblKey: 'tbl-1',
      headers: ['**字段**', '值'],
      aligns: ['left', 'right'],
      rows: [['=SUM(A1)', '`sk-proj-secret123456`']],
      isDoc: true,
      inlineCtx: { agentNames: [] },
    };
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });

    let tree = renderHooked(() => MarkdownTableBlock(props));
    (findTableActionButton(tree, 'copy')!.props.onClick as () => void)();
    await flushMicrotasks();
    expect(writeText).toHaveBeenCalledWith('字段\t值\n=SUM(A1)\t[REDACTED]');
    tree = renderHooked(() => MarkdownTableBlock(props));
    expect(collectText(findTableActionButton(tree, 'copy'))).toContain('已复制');
    vi.advanceTimersByTime(1500);
    tree = renderHooked(() => MarkdownTableBlock(props));
    expect(collectText(findTableActionButton(tree, 'copy'))).toContain('复制表格');

    // Copy failure never reports 已复制 and shows role="status" banner
    const failWrite = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: failWrite } }, configurable: true });
    (findTableActionButton(tree, 'copy')!.props.onClick as () => void)();
    await flushMicrotasks();
    tree = renderHooked(() => MarkdownTableBlock(props));
    expect(collectText(findTableActionButton(tree, 'copy'))).toContain('复制失败');
    expect(collectText(findTableActionButton(tree, 'copy'))).not.toContain('已复制');
    expect(collectText(tree)).toContain('剪贴板不可用，请手动选中表格内容复制');
    vi.advanceTimersByTime(3000);
    tree = renderHooked(() => MarkdownTableBlock(props));
    expect(collectText(findTableActionButton(tree, 'copy'))).toContain('复制表格');

    // Download CSV success with BOM + neutralized formula + cleanup
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => { blobs.push(b); return 'blob:csv-1'; }) as typeof URL.createObjectURL;
    const revokeSpy = vi.fn();
    URL.revokeObjectURL = revokeSpy;
    const anchor = { href: '', download: '', style: { display: '' }, click: vi.fn() };
    Object.defineProperty(globalThis, 'document', {
      value: { createElement: vi.fn(() => anchor), body: { appendChild: vi.fn(), removeChild: vi.fn() } },
      configurable: true,
    });
    (findTableActionButton(tree, 'download-csv')!.props.onClick as () => void)();
    tree = renderHooked(() => MarkdownTableBlock(props));
    expect(collectText(findTableActionButton(tree, 'download-csv'))).toContain('已下载');
    expect(revokeSpy).toHaveBeenCalledWith('blob:csv-1');
    const csvBytes = new Uint8Array(await blobs[0].arrayBuffer());
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(await blobs[0].text()).toBe('字段,值\r\n\'=SUM(A1),[REDACTED]');

    // Unmount clears active download timer cleanly
    resetHooks();
    expect(clearSpy).toHaveBeenCalled();

    // Download failure when document unavailable shows role="status" guidance
    Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true });
    tree = renderHooked(() => MarkdownTableBlock(props));
    (findTableActionButton(tree, 'download-csv')!.props.onClick as () => void)();
    tree = renderHooked(() => MarkdownTableBlock(props));
    expect(collectText(findTableActionButton(tree, 'download-csv'))).toContain('下载失败');
    expect(collectText(tree)).toContain('当前环境不支持文件下载，请改用「复制表格」');
    vi.advanceTimersByTime(3000);
    tree = renderHooked(() => MarkdownTableBlock(props));
    expect(collectText(findTableActionButton(tree, 'download-csv'))).toContain('下载 CSV');

    // Unmounting while copy promise is in flight never schedules a stray timeout
    resetHooks();
    const setSpy = vi.spyOn(window, 'setTimeout');
    let resolveDeferred!: () => void;
    const deferredWrite = vi.fn(() => new Promise<void>((r) => { resolveDeferred = r; }));
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: deferredWrite } }, configurable: true });
    tree = renderHooked(() => MarkdownTableBlock(props));
    (findTableActionButton(tree, 'copy')!.props.onClick as () => void)();
    resetHooks();
    resolveDeferred();
    await flushMicrotasks();
    expect(setSpy).not.toHaveBeenCalled();
  });
});
