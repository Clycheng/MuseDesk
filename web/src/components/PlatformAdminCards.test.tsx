import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { PlatformAdminPlanCard, type PlatformAdminPlanApproval } from '@/components/PlatformAdminCards';
import { mapAdminPlanPreviewFromWire } from '@/stores/slices/adminMappers';
import { useI18nStore } from '@/lib/i18n';

describe('PlatformAdminPlanCard (US-03L4 Track A)', () => {
  const initialLocale = useI18nStore.getState().locale;

  afterEach(() => {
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
});
