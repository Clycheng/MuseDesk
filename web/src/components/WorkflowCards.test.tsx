import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, ChatMessage, WorkflowDeliverable, WorkflowState, WorkflowStep } from '@/types/musedesk';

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
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN',
    setLocale: vi.fn(),
    t: (key: string) => key,
    pick: <T,>(zh: T, _en: T) => zh,
  }),
}));

import {
  WorkflowApprovalCard,
  WorkflowBlockedCard,
  WorkflowDeliverableCard,
  WorkflowEmptyWelcome,
  WorkflowProcessFold,
} from '@/components/WorkflowCards';
import { copyPlainText, formatBytes, formatClock } from '@/components/workflowCardUtils';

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

const agents: Agent[] = [
  {
    id: 'h1:a1',
    rawId: 'a1',
    hostId: 'h1',
    name: '林深',
    role: '调研分析',
    engine: 'Codex',
    grad: 1,
    workspace: '/code/app',
    status: 'idle',
  },
  {
    id: 'h1:a2',
    rawId: 'a2',
    hostId: 'h1',
    name: '顾言',
    role: '质检主编',
    engine: 'Codex',
    grad: 2,
    workspace: '/code/app',
    status: 'idle',
  },
];

const steps: WorkflowStep[] = [
  { stepId: 's1', title: '深度调研', agentId: 'h1:a1', isReviewStep: false, status: 'done', bounceCount: 0, deliverables: [] },
  { stepId: 's2', title: '终稿质检', agentId: 'h1:a2', isReviewStep: true, status: 'pending', bounceCount: 2, deliverables: [] },
];

function makeWorkflow(overrides: Partial<WorkflowState> = {}): WorkflowState {
  return {
    templateId: 'custom-tpl',
    gateMode: 'checkpoint',
    status: 'waiting_approval',
    currentStepIndex: 0,
    maxBounces: 2,
    activeRound: 1,
    updatedAt: 1700000000000,
    steps,
    ...overrides,
  };
}

describe('WorkflowCards modular split and regression coverage', () => {
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;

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
  });

  it('formats bytes, clock strings, and copies plain text via clipboard API', async () => {
    expect(formatBytes(0)).toBe('');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(formatClock(undefined)).toBe('');
    expect(formatClock(new Date(2026, 11, 30, 9, 5).getTime())).toBe('09:05');

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });
    await expect(copyPlainText('hello world')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello world');
  });

  it('renders WorkflowEmptyWelcome with steps and triggers send/fill prompt callbacks', () => {
    const onSendPrompt = vi.fn();
    const onFillPrompt = vi.fn();
    const tree = renderHooked(() =>
      WorkflowEmptyWelcome({
        threadName: '增长策划组',
        workflow: makeWorkflow(),
        agents,
        isSimple: true,
        onSendPrompt,
        onFillPrompt,
      }),
    );

    const card = findByTestId(tree, 'workflow-empty-welcome');
    expect(card).not.toBeNull();
    const text = collectText(card);
    expect(text).toContain('增长策划组');
    expect(text).toContain('林深');
    expect(text).toContain('顾言');
    expect(text).toContain('质检把关');

    const buttons = findAllByType(card, 'button');
    // 2 example rows x (send button + fill button) = 4 buttons
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    (buttons[0].props.onClick as () => void)();
    (buttons[1].props.onClick as () => void)();
    expect(onSendPrompt).toHaveBeenCalledTimes(1);
    expect(onFillPrompt).toHaveBeenCalledTimes(1);
    expect(onSendPrompt.mock.calls[0][0]).toBe(onFillPrompt.mock.calls[0][0]);
  });

  it('toggles WorkflowProcessFold revision details and tags reject vs draft messages', () => {
    const messages: ChatMessage[] = [
      {
        id: 'm1',
        from: 'h1:a1',
        text: '第一版初稿',
        ts: Date.now(),
        workflowMeta: { kind: 'process', attempt: 1, runRound: 1, stepId: 's1', stepIndex: 0, stepTitle: '深度调研' },
      },
      {
        id: 'm2',
        from: 'h1:a2',
        text: '请补充竞品数据',
        ts: Date.now(),
        workflowMeta: {
          kind: 'review_reject',
          attempt: 2,
          runRound: 1,
          stepId: 's2',
          stepIndex: 1,
          stepTitle: '终稿质检',
        },
      },
    ];

    let tree = renderHooked(() => WorkflowProcessFold({ messages, agents }));
    expect(collectText(tree)).toContain('林深与顾言完成了 2 轮修订（共 2 条过程消息）');
    expect(collectText(tree)).not.toContain('质检修改意见');

    const toggleBtn = findAllByType(tree, 'button')[0];
    (toggleBtn.props.onClick as () => void)();
    tree = renderHooked(() => WorkflowProcessFold({ messages, agents }));
    const expandedText = collectText(tree);
    expect(expandedText).toContain('收起过程');
    expect(expandedText).toContain('第 1 轮草稿');
    expect(expandedText).toContain('质检修改意见');
  });

  it('renders WorkflowDeliverableCard with expand, copy, and file preview/download callbacks', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });

    const onPreviewFile = vi.fn();
    const onDownloadFile = vi.fn();
    const deliverable: WorkflowDeliverable = {
      id: 'd1',
      stepId: 's1',
      stepIndex: 0,
      round: 1,
      title: '市场调研报告',
      summary: '摘要一两句',
      content: '第一行内容\n第二行详细结论',
      agentId: 'h1:a1',
      agentName: '林深',
      ts: Date.now(),
      fileName: 'report.md',
      filePath: 'docs/report.md',
      fileSize: 4096,
    };

    let tree = renderHooked(() =>
      WorkflowDeliverableCard({
        deliverable,
        step: steps[0],
        stepIndex: 0,
        totalSteps: 2,
        agent: agents[0],
        isSimple: true,
        highlighted: true,
        onPreviewFile,
        onDownloadFile,
      }),
    );

    const card = findByTestId(tree, 'workflow-deliverable-card');
    expect(card).not.toBeNull();
    expect(String(card?.props.className)).toContain('workflow-deliverable-highlight');
    expect(collectText(card)).toContain('第 1 步成果');
    expect(collectText(card)).toContain('report.md');
    expect(collectText(card)).toContain('4.0 KB');

    const buttons = findAllByType(card, 'button');
    const byLabel = (label: string) => buttons.find((b) => collectText(b).includes(label))!;
    (byLabel('预览').props.onClick as () => void)();
    (byLabel('下载').props.onClick as () => void)();
    expect(onPreviewFile).toHaveBeenCalledWith('docs/report.md', 'report.md');
    expect(onDownloadFile).toHaveBeenCalledWith('docs/report.md', 'report.md');

    (byLabel('展开全文').props.onClick as () => void)();
    await (byLabel('复制内容').props.onClick as () => Promise<void>)();
    expect(writeText).toHaveBeenCalledWith('第一行内容\n第二行详细结论');

    tree = renderHooked(() =>
      WorkflowDeliverableCard({
        deliverable,
        step: steps[0],
        stepIndex: 0,
        totalSteps: 2,
        agent: agents[0],
        isSimple: true,
        onPreviewFile,
        onDownloadFile,
      }),
    );
    expect(collectText(tree)).toContain('收起');
    expect(collectText(tree)).toContain('已复制');

    vi.advanceTimersByTime(2000);
    tree = renderHooked(() =>
      WorkflowDeliverableCard({
        deliverable,
        step: steps[0],
        stepIndex: 0,
        totalSteps: 2,
        agent: agents[0],
        isSimple: true,
      }),
    );
    expect(collectText(tree)).toContain('复制内容');
  });

  it('guards WorkflowApprovalCard against double submit and triggers revise callback', () => {
    const onApprove = vi.fn();
    const onRequestRevise = vi.fn();
    const wf = makeWorkflow({ currentStepIndex: 0 });

    let tree = renderHooked(() => WorkflowApprovalCard({ workflow: wf, agents, onApprove, onRequestRevise }));
    const approveBtn = findByTestId(tree, 'workflow-approve-btn')!;
    const reviseBtn = findByTestId(tree, 'workflow-revise-btn')!;
    expect(collectText(tree)).toContain('第 1 步成果已就绪，等你拍板');
    expect(collectText(tree)).toContain('顾言');

    (reviseBtn.props.onClick as () => void)();
    expect(onRequestRevise).toHaveBeenCalledTimes(1);

    (approveBtn.props.onClick as () => void)();
    tree = renderHooked(() => WorkflowApprovalCard({ workflow: wf, agents, onApprove, onRequestRevise }));
    const lockedApproveBtn = findByTestId(tree, 'workflow-approve-btn')!;
    expect(lockedApproveBtn.props.disabled).toBe(true);
    expect(collectText(lockedApproveBtn)).toContain('提交中');
    (lockedApproveBtn.props.onClick as () => void)();
    expect(onApprove).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(6000);
    tree = renderHooked(() => WorkflowApprovalCard({ workflow: wf, agents, onApprove, onRequestRevise }));
    expect(findByTestId(tree, 'workflow-approve-btn')?.props.disabled).toBe(false);
  });

  it('renders WorkflowBlockedCard for review-limit vs step-error modes and fires action callbacks', () => {
    const onAcceptBlocked = vi.fn();
    const onRetryStep = vi.fn();
    const onSupplement = vi.fn();
    const onCancelTask = vi.fn();

    // 1. Review bounce limit mode
    const reviewBlockedWf = makeWorkflow({
      status: 'blocked',
      currentStepIndex: 1,
      blockedReason: '摘要未包含对比表',
      blockedDraftSummary: '已写完主体段落',
    });
    let tree = renderHooked(() =>
      WorkflowBlockedCard({
        workflow: reviewBlockedWf,
        agents,
        onAcceptBlocked,
        onRetryStep,
        onSupplement,
        onCancelTask,
      }),
    );
    const reviewCard = findByTestId(tree, 'workflow-blocked-card')!;
    expect(reviewCard.props['data-blocked-kind']).toBe('review_limit');
    expect(collectText(reviewCard)).toContain('质检打回已达上限（2/2 次）');
    expect(collectText(reviewCard)).toContain('采纳当前版本并定稿');

    (findByTestId(tree, 'workflow-blocked-supplement')!.props.onClick as () => void)();
    expect(onSupplement).toHaveBeenCalledTimes(1);
    (findByTestId(tree, 'workflow-blocked-accept')!.props.onClick as () => void)();
    expect(onAcceptBlocked).toHaveBeenCalledTimes(1);

    // 2. Step execution error mode (fresh hooks)
    resetHooks();
    const execErrorWf = makeWorkflow({
      status: 'blocked',
      currentStepIndex: 0,
      blockedReason: '步骤执行出错：模型超时',
    });
    tree = renderHooked(() =>
      WorkflowBlockedCard({
        workflow: execErrorWf,
        agents,
        onAcceptBlocked,
        onRetryStep,
        onSupplement,
        onCancelTask,
      }),
    );
    const errCard = findByTestId(tree, 'workflow-blocked-card')!;
    expect(errCard.props['data-blocked-kind']).toBe('step_error');
    expect(collectText(errCard)).toContain('当前步骤执行异常，流水线已暂停');

    (findByTestId(tree, 'workflow-blocked-retry')!.props.onClick as () => void)();
    expect(onRetryStep).toHaveBeenCalledTimes(1);

    // Release lock then test cancel
    vi.advanceTimersByTime(6000);
    tree = renderHooked(() =>
      WorkflowBlockedCard({
        workflow: execErrorWf,
        agents,
        onAcceptBlocked,
        onRetryStep,
        onSupplement,
        onCancelTask,
      }),
    );
    (findByTestId(tree, 'workflow-blocked-cancel')!.props.onClick as () => void)();
    expect(onCancelTask).toHaveBeenCalledTimes(1);
  });
});
