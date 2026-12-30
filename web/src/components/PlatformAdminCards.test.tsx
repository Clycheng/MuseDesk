import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminReceipt, Thread } from '@/types/musedesk';

interface HookCell {
  value: unknown;
  deps?: unknown[];
  cleanup?: () => void;
}

const hookState = {
  active: false,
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
      if (!hookState.active) return actual.useState(initial);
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
      if (!hookState.active) return actual.useEffect(fn, deps);
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
  };
});

vi.mock('@/lib/i18n', async () => {
  const actual = await vi.importActual<typeof import('@/lib/i18n')>('@/lib/i18n');
  return {
    ...actual,
    useT: () => {
      if (!hookState.active) return actual.useT();
      const locale = actual.useI18nStore.getState().locale;
      return {
        locale,
        setLocale: actual.useI18nStore.getState().setLocale,
        t: (k: string) => k,
        pick: (zh: string, en: string) => (locale === 'zh-CN' ? zh : en),
      };
    },
  };
});

import {
  PlatformAdminPlanCard,
  type PlatformAdminPlanApproval,
  PlatformAdminReceiptCard,
} from '@/components/PlatformAdminCards';
import { useI18nStore } from '@/lib/i18n';
import { mapAdminPlanPreviewFromWire } from '@/stores/slices/adminMappers';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetInteractiveHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  hookState.active = false;
}

function renderInteractive<T>(fn: () => T): T {
  hookState.active = true;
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

function findAllByTestId(node: ReactNode, testId: string, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAllByTestId(item, testId, out);
    return out;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props['data-testid'] === testId) out.push(node as AnyEl);
    findAllByTestId(props.children as ReactNode, testId, out);
  }
  return out;
}

function findElementsWithProp(node: ReactNode, propName: string, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findElementsWithProp(item, propName, out);
    return out;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (propName in props) out.push(node as AnyEl);
    findElementsWithProp(props.children as ReactNode, propName, out);
  }
  return out;
}

describe('PlatformAdminPlanCard (US-03L4 Track A)', () => {
  const initialLocale = useI18nStore.getState().locale;

  afterEach(() => {
    resetInteractiveHooks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useI18nStore.setState({ locale: initialLocale });
  });

  it('keeps create-only plans backwards compatible with zero update/delete blocks', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const approval: PlatformAdminPlanApproval = {
      reqId: 'req-create',
      kind: 'platform_admin_plan',
      cmd: '创建研发小组',
      done: false,
      adminPlanPreview: {
        summary: '为 MuseDesk 创建 1 位前端员工和 1 个协作群',
        createAgents: [
          {
            name: '林夏',
            role: '前端工程师',
            workspaceName: 'MuseDesk',
            engineDisplayName: 'Codex',
            permissionMode: 'ask',
            skillNames: ['frontend-design'],
          },
        ],
        createGroups: [
          {
            name: '前端交付群',
            workspaceName: 'MuseDesk',
            hasWorkflow: false,
            members: [{ name: '林夏', isNew: true, isLead: true }],
          },
        ],
      },
    };

    const html = renderToStaticMarkup(<PlatformAdminPlanCard approval={approval} uiMode="geek" onAnswer={() => {}} />);
    expect(html).toContain('data-testid="approval-card-admin-plan"');
    expect(html).toMatch(/新建 1 位员工 · 1 个群|1 employee · 1 group/);
    expect(html).toContain('林夏');
    expect(html).toContain('前端交付群');
    expect(html).toMatch(/批准并创建|Approve &amp; Create/);
    expect(html).not.toContain('data-testid="admin-plan-update-groups"');
    expect(html).not.toContain('data-testid="admin-plan-delete-warning"');
  });

  it('renders updateGroups member and lead adjustments in an amber preview block', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const approval: PlatformAdminPlanApproval = {
      reqId: 'req-update',
      kind: 'platform_admin_plan',
      cmd: '调整群成员',
      done: false,
      adminPlanPreview: {
        summary: '为 MuseDesk 研发群补充测试工程师并变更组长',
        updateGroups: [
          {
            groupId: 'g_dev',
            name: 'MuseDesk研发群',
            workspaceLabel: 'MuseDesk',
            addMembers: ['测试工程师'],
            removeMembers: ['临时助手'],
            leadAgentName: '架构师',
            summary: '保留全部历史消息与工作流配置',
          },
        ],
      },
    };

    const html = renderToStaticMarkup(<PlatformAdminPlanCard approval={approval} uiMode="geek" onAnswer={() => {}} />);
    expect(html).toContain('data-testid="admin-plan-update-groups"');
    expect(html).toContain('data-testid="admin-plan-update-group-item"');
    expect(html).toMatch(/调整 1 个群|update 1 group/);
    expect(html).toContain('MuseDesk研发群');
    expect(html).toContain('+ 测试工程师');
    expect(html).toContain('- 临时助手');
    expect(html).toMatch(/(组长|Lead) → 架构师/);
    expect(html).toContain('保留全部历史消息与工作流配置');
    expect(html).toMatch(/批准并调整|Approve &amp; Update/);
    expect(html).not.toContain('data-testid="admin-plan-delete-warning"');
  });

  it('renders red delete warning previews for deleteAgents and deleteGroups with workspace, message count, and memory count', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const approval: PlatformAdminPlanApproval = {
      reqId: 'req-delete',
      kind: 'platform_admin_plan',
      cmd: '清理历史成员与群组',
      done: false,
      adminPlanPreview: {
        summary: '清理已归档的旧员工与旧项目群',
        deleteAgents: [
          {
            id: 'a_old_1',
            name: '旧测试员',
            role: 'QA',
            workspaceLabel: 'MuseDesk',
            messageCount: 128,
            memoryCount: 14,
            ageMinutes: 240,
            withinFreeWindow: false,
          },
        ],
        deleteGroups: [
          {
            id: 'g_old_1',
            name: '废弃调研群',
            workspaceId: '__general__',
            isGeneralWorkspace: true,
            messageCount: 64,
            memoryCount: 9,
            ageMinutes: 15,
            withinFreeWindow: true,
          },
        ],
      },
    };

    const html = renderToStaticMarkup(<PlatformAdminPlanCard approval={approval} uiMode="geek" onAnswer={() => {}} />);
    expect(html).toContain('data-testid="admin-plan-delete-warning"');
    expect(html).toContain('data-testid="admin-plan-delete-agents"');
    expect(html).toContain('data-testid="admin-plan-delete-groups"');
    expect(html).toContain('border-rose-500/45');
    expect(html).toContain('bg-[#d92d20]');
    expect(html).toMatch(/待删除员工（1）与群组（1）|Pending Deletion · 1 employees, 1 groups/);
    expect(html).toContain('旧测试员');
    expect(html).toContain('MuseDesk');
    expect(html).toMatch(/128 条消息|128 msgs/);
    expect(html).toMatch(/14 条记忆|14 memories/);
    expect(html).toMatch(/已创建 240 分钟|240m old/);
    expect(html).toContain('废弃调研群');
    expect(html).toMatch(/通用空间|General/);
    expect(html).toMatch(/64 条消息|64 msgs/);
    expect(html).toMatch(/9 条记忆|9 memories/);
    expect(html).toMatch(/30 分钟内新建|Created ≤30m ago/);
    expect(html).toMatch(/确认删除|Confirm Delete/);
  });

  it('uses combined apply label when a plan mixes creates/updates with deletes and renders resolved cards cleanly', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const mixed: PlatformAdminPlanApproval = {
      reqId: 'req-mixed',
      kind: 'platform_admin_plan',
      cmd: '替换成员',
      done: false,
      adminPlanPreview: {
        summary: '新增新成员并移除旧成员',
        createAgents: [{ name: '新研发', role: '后端', workspaceName: 'MuseDesk' }],
        deleteAgents: [{ id: 'a_legacy', name: '旧研发', workspaceLabel: 'MuseDesk', messageCount: 5, memoryCount: 2 }],
      },
    };
    const mixedHtml = renderToStaticMarkup(<PlatformAdminPlanCard approval={mixed} uiMode="geek" onAnswer={() => {}} />);
    expect(mixedHtml).toMatch(/批准并执行变更|Approve &amp; Apply/);
    expect(mixedHtml).toContain('data-testid="admin-plan-delete-warning"');

    const resolvedHtml = renderToStaticMarkup(
      <PlatformAdminPlanCard approval={{ ...mixed, done: true, decision: 'approved' }} uiMode="geek" onAnswer={() => {}} />,
    );
    expect(resolvedHtml).toContain('data-testid="approval-card-admin-plan-resolved"');
    expect(resolvedHtml).toContain('data-decision="approved"');
  });

  it('preserves red delete warnings end-to-end from wire JSON through mapAdminPlanPreviewFromWire into PlatformAdminPlanCard', () => {
    const wirePreview = mapAdminPlanPreviewFromWire({
      summary: '清理老员工',
      deleteAgents: [
        { id: 'a_old_wire', name: '线协议旧员工', workspaceId: 'ws_md', workspaceLabel: 'MuseDesk', messageCount: 33, memoryCount: 4, ageMinutes: 95 },
      ],
    });
    expect(wirePreview?.deleteAgents).toHaveLength(1);
    const html = renderToStaticMarkup(
      <PlatformAdminPlanCard
        approval={{ reqId: 'req-wire', kind: 'platform_admin_plan', cmd: 'delete', done: false, adminPlanPreview: wirePreview }}
        uiMode="geek"
        onAnswer={() => {}}
      />,
    );
    expect(html).toContain('data-testid="admin-plan-delete-warning"');
    expect(html).toContain('border-rose-500/45');
    expect(html).toContain('bg-[#d92d20]');
    expect(html).toContain('线协议旧员工');
    expect(html).toMatch(/33 条消息|33 msgs/);
    expect(html).toMatch(/确认删除|Confirm Delete/);
  });

  it('maps and renders updateAgents preview in PlatformAdminPlanCard', () => {
    const wirePreview = mapAdminPlanPreviewFromWire({
      summary: '修正员工姓名与岗位',
      updateAgents: [
        { agentId: 'a_1', currentName: '周衡 4 2', newName: '周明', currentRole: '旧岗', newRole: '短视频总编导', newGrad: 4 },
      ],
    });
    expect(wirePreview?.updateAgents).toHaveLength(1);
    const html = renderToStaticMarkup(
      <PlatformAdminPlanCard
        approval={{ reqId: 'req-upd-ag', kind: 'platform_admin_plan', cmd: 'update', done: false, adminPlanPreview: wirePreview }}
        uiMode="geek"
        onAnswer={() => {}}
      />,
    );
    expect(html).toContain('data-testid="admin-plan-update-agents"');
    expect(html).toContain('周衡 4 2 → 周明');
    expect(html).toContain('旧岗 → 短视频总编导');
  });

  it('renders PlatformAdminReceiptCard for applied and partial_failed receipts and fires jump callbacks', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const existingThread: Thread = {
      id: 'h1:g_new',
      rawId: 'g_new',
      hostId: 'h1',
      type: 'group',
      name: '增长交付群',
      agentId: '',
      members: [],
      lead: '',
      workspace: '/code/app',
      workspaceId: 'ws_app',
      changes: 0,
      writer: null,
      typing: [],
      messages: [],
    };
    const appliedReceipt: AdminReceipt = {
      id: 'rcpt_1',
      auditId: 'aud_1',
      createdAt: 1700000000000,
      status: 'applied',
      summary: '创建 1 位员工和 1 个群',
      createdGroups: [{ threadId: 'h1:g_new', name: '增长交付群', memberCount: 3, hasWorkflow: true }],
      createdAgents: [{ agentId: 'a_new', threadId: 'h1:t_missing', name: '林夏', role: '前端工程师' }],
    };

    const appliedHtml = renderToStaticMarkup(
      <PlatformAdminReceiptCard receipt={appliedReceipt} threads={[existingThread]} onJumpToThread={() => {}} />,
    );
    expect(appliedHtml).toContain('data-testid="admin-receipt-card"');
    expect(appliedHtml).toContain('data-receipt-status="applied"');
    expect(appliedHtml).toMatch(/已完成组建 · 新建 1 位员工、1 个群|Created · 1 employee, 1 group/);
    expect(appliedHtml).toMatch(/进入群聊|Open group/);
    expect(appliedHtml).toMatch(/会话已不存在|Thread removed/);

    // Interactive jump callback verification
    const onJumpToThread = vi.fn();
    const tree = renderInteractive(() =>
      PlatformAdminReceiptCard({ receipt: appliedReceipt, threads: [existingThread], onJumpToThread }),
    );
    const jumpComponents = findElementsWithProp(tree, 'targetType');
    expect(jumpComponents).toHaveLength(2);
    expect(jumpComponents[0].props.exists).toBe(true);
    expect(jumpComponents[1].props.exists).toBe(false);
    (jumpComponents[0].props.onClick as () => void)();
    expect(onJumpToThread).toHaveBeenCalledTimes(1);
    expect(onJumpToThread).toHaveBeenCalledWith('h1:g_new');
    resetInteractiveHooks();

    // Partial failure with English CJK error fallback
    useI18nStore.setState({ locale: 'en' });
    const partialReceipt: AdminReceipt = {
      id: 'rcpt_2',
      auditId: 'aud_2',
      createdAt: 1700000001000,
      status: 'partial_failed',
      summary: '部分失败',
      errorMessage: '第 2 位员工创建失败：模型不可用',
    };
    const partialHtml = renderToStaticMarkup(
      <PlatformAdminReceiptCard receipt={partialReceipt} threads={[]} onJumpToThread={() => {}} />,
    );
    expect(partialHtml).toContain('data-receipt-status="partial_failed"');
    expect(partialHtml).toContain('Partially completed');
    expect(partialHtml).toContain('Some items could not be created; completed items remain ready below.');
  });

  it('guards PlatformAdminPlanCard against double-submit and fires approve/reject callbacks cleanly', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    useI18nStore.setState({ locale: 'zh-CN' });

    const onAnswer = vi.fn();
    const approval: PlatformAdminPlanApproval = {
      reqId: 'req-click',
      kind: 'platform_admin_plan',
      cmd: '创建员工',
      done: false,
      adminPlanPreview: { summary: '创建 1 位研发员工', createAgents: [{ name: '阿明', role: '后端', workspaceName: 'MuseDesk' }] },
    };

    let tree = renderInteractive(() => PlatformAdminPlanCard({ approval, uiMode: 'geek', onAnswer }));
    const approveBtn = findAllByTestId(tree, 'admin-plan-approve-btn')[0];
    const rejectBtn = findAllByTestId(tree, 'admin-plan-reject-btn')[0];
    expect(approveBtn.props.disabled).toBe(false);
    expect(rejectBtn.props.disabled).toBe(false);

    // Click approve -> locks both buttons and ignores immediate duplicate click
    (approveBtn.props.onClick as () => void)();
    tree = renderInteractive(() => PlatformAdminPlanCard({ approval, uiMode: 'geek', onAnswer }));
    const lockedApprove = findAllByTestId(tree, 'admin-plan-approve-btn')[0];
    const lockedReject = findAllByTestId(tree, 'admin-plan-reject-btn')[0];
    expect(lockedApprove.props.disabled).toBe(true);
    expect(lockedApprove.props['data-submitting']).toBe('true');
    expect(lockedReject.props.disabled).toBe(true);
    (lockedApprove.props.onClick as () => void)();
    (lockedReject.props.onClick as () => void)();
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(true);

    // Releases lock after 10s fallback timeout, allowing reject trigger
    vi.advanceTimersByTime(10000);
    tree = renderInteractive(() => PlatformAdminPlanCard({ approval, uiMode: 'geek', onAnswer }));
    const unlockedReject = findAllByTestId(tree, 'admin-plan-reject-btn')[0];
    expect(unlockedReject.props.disabled).toBe(false);
    (unlockedReject.props.onClick as () => void)();
    expect(onAnswer).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenLastCalledWith(false);
  });
});
