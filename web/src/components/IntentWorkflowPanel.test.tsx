import {
  buildIntentWorkflowDraft,
  INTENT_WORKFLOW_EXAMPLES,
  toIntentAgentCandidates,
  type IntentWorkflowDraft,
} from '@musedesk/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntentWorkflowPanel, resolveScopedIntentAgents } from '@/components/IntentWorkflowPanel';
import { buildCustomStepsFromIntentDraft } from '@/features/group/modals/groupWorkflowHelpers';
import { useI18nStore } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, WorkspaceInfo } from '@/types/musedesk';

function makeAgent(overrides: Partial<Agent> & { rawId: string; name: string; role: string }): Agent {
  return {
    id: `h1:${overrides.rawId}`,
    hostId: 'h1',
    engine: 'claude',
    grad: 0,
    workspace: '/tmp/ws-alpha',
    status: 'idle',
    ...overrides,
  };
}

describe('IntentWorkflowPanel (US-03J1)', () => {
  const initialLocale = useI18nStore.getState().locale;
  const initialWsState = useWorkspaceStore.getState();

  afterEach(() => {
    useI18nStore.setState({ locale: initialLocale });
    useWorkspaceStore.setState({
      selectedWorkspaceId: initialWsState.selectedWorkspaceId,
      workspaces: initialWsState.workspaces,
      threads: initialWsState.threads,
    });
  });

  const marketAgents: Agent[] = [
    makeAgent({
      rawId: 'a_miner',
      name: '林深',
      role: '市场痛点调研员',
      profile: { summary: '挖掘公开社区痛点与付费信号', boundSkills: ['market-pain-miner'] },
    }),
    makeAgent({
      rawId: 'a_biz',
      name: '苏明',
      role: '竞品与商业分析师',
      profile: { summary: '竞品定价拆解与机会论证', boundSkills: ['market-research'] },
    }),
    makeAgent({
      rawId: 'a_pm',
      name: '许知',
      role: '产品规划与评审',
      profile: { summary: '产品规划与方案评审', boundSkills: ['prd-spec-writer'] },
    }),
  ];

  it('renders compact 0-token header, input, and all clickable scenario chips without preview when empty', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(<IntentWorkflowPanel agents={marketAgents} onApply={() => {}} />);

    expect(html).toContain('data-testid="intent-workflow-panel"');
    expect(html).toMatch(/一句话生成业务流水线（0 延迟）|1-Sentence Workflow Builder \(0 Latency\)/);
    expect(html).toContain('0 Token');
    expect(html).toContain('data-testid="intent-workflow-input"');
    for (const ex of INTENT_WORKFLOW_EXAMPLES) {
      expect(html).toContain(`data-testid="intent-chip-${ex.scenarioId}"`);
      expect(html).toContain(ex.label);
    }
    expect(html).not.toContain('data-testid="intent-workflow-preview"');
  });

  it('renders instant 0-latency preview with matched workspace agents and apply CTA', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <IntentWorkflowPanel
        agents={marketAgents}
        initialIntent="帮我挖掘跨境独立站用户痛点与竞品机会"
        onApply={() => {}}
      />,
    );

    expect(html).toContain('data-testid="intent-workflow-preview"');
    expect(html).toContain('市场痛点与竞品调研组');
    expect(html).toContain('痛点情报挖掘');
    expect(html).toContain('机会筛选与商业论证');
    expect(html).toContain('验证方案与落地排期');
    expect(html).toContain('林深');
    expect(html).toContain('苏明');
    expect(html).toContain('许知');
    expect(html).toContain('data-testid="intent-workflow-apply"');
    expect(html).toMatch(/套用到群配置|Apply to Group/);
    expect(html).not.toContain('data-testid="intent-unmatched-tip"');
  });

  it('shows unmatched role hint referencing Platform Admin when current workspace lacks roles', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const partialAgents: Agent[] = [
      makeAgent({
        rawId: 'a_admin',
        name: '平台秘书',
        role: '市场调研与产品规划',
        isPlatformAdmin: true,
        profile: { boundSkills: ['market-pain-miner', 'prd-spec-writer'] },
      }),
      makeAgent({
        rawId: 'a_miner_only',
        name: '林深',
        role: '市场调研员',
        profile: { boundSkills: ['market-pain-miner'] },
      }),
    ];

    const html = renderToStaticMarkup(
      <IntentWorkflowPanel
        agents={partialAgents}
        initialIntent="挖掘目标市场痛点与竞品分析"
        onApply={() => {}}
      />,
    );

    expect(html).toContain('data-testid="intent-unmatched-tip"');
    expect(html).toMatch(/平台秘书|Platform Admin/);
    expect(html).toMatch(/待补齐|Unmatched/);
    expect(html).toContain('林深');
  });

  it('supports collapsed mode hiding body controls cleanly', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <IntentWorkflowPanel agents={marketAgents} defaultExpanded={false} onApply={() => {}} />,
    );
    expect(html).toContain('data-testid="intent-workflow-toggle"');
    expect(html).not.toContain('data-testid="intent-workflow-input"');
  });

  it('maps applied intent draft into deduplicated custom workflow steps and valid review step index', () => {
    const devAgents: Agent[] = [
      makeAgent({ rawId: 'a_pm', name: '产品经理', role: '产品经理', profile: { boundSkills: ['prd-spec-writer'] } }),
      makeAgent({ rawId: 'a_dev', name: '前端研发', role: '全栈研发工程师', profile: { boundSkills: ['code-review-guard'] } }),
      makeAgent({ rawId: 'a_rev', name: '审查专家', role: '代码审查架构师', profile: { boundSkills: ['code-review-guard'] } }),
      makeAgent({ rawId: 'a_qa', name: '测试同学', role: '独立测试 QA 工程师', profile: { boundSkills: ['proposal-audit'] } }),
    ];

    const draft = buildIntentWorkflowDraft('开发新页面并完成代码审查与测试上线', toIntentAgentCandidates(devAgents));
    const onApply = vi.fn<(d: IntentWorkflowDraft) => void>();
    onApply(draft);
    expect(onApply).toHaveBeenCalledTimes(1);

    const mapped = buildCustomStepsFromIntentDraft(draft, 5);
    expect(mapped.customSteps).toHaveLength(4);
    expect(mapped.matchedRawIds).toEqual(['a_pm', 'a_dev', 'a_rev', 'a_qa']);
    expect(mapped.customSteps.map((s) => s.title)).toEqual(['需求与边界确认', '编码实现', '代码审查', '独立测试验收']);
    expect(mapped.reviewStepIdx).toBe(3);

    const capped = buildCustomStepsFromIntentDraft(draft, 2);
    expect(capped.customSteps).toHaveLength(2);
    expect(capped.matchedRawIds).toEqual(['a_pm', 'a_dev']);
  });

  it('strictly isolates candidates to selectedWorkspaceId when parent passes host-wide agents (N-workspace red line)', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const workspaces: WorkspaceInfo[] = [
      { id: 'ws_a', name: '空间A', rootPath: '/tmp/ws-a', sessionCount: 1, docCount: 0, lastActiveAt: 100 },
      { id: 'ws_b', name: '空间B', rootPath: '/tmp/ws-b', sessionCount: 1, docCount: 0, lastActiveAt: 200 },
    ];
    useWorkspaceStore.setState({
      selectedWorkspaceId: 'ws_a',
      workspaces,
      threads: [],
    });

    const hostWideAgents: Agent[] = [
      makeAgent({
        rawId: 'a_ws_a_miner',
        name: '空间A调研员',
        role: '市场痛点调研员',
        workspace: '/tmp/ws-a',
        profile: { boundSkills: ['market-pain-miner'] },
      }),
      makeAgent({
        rawId: 'a_ws_b_biz',
        name: '空间B商业分析',
        role: '竞品与商业分析师',
        workspace: '/tmp/ws-b',
        profile: { boundSkills: ['market-research'] },
      }),
      makeAgent({
        rawId: 'a_ws_b_pm',
        name: '空间B产品经理',
        role: '产品规划与评审',
        workspace: '/tmp/ws-b',
        profile: { boundSkills: ['prd-spec-writer'] },
      }),
    ];

    // Verify live store-backed scoping helper directly (SSR renderToStaticMarkup reads Zustand getInitialState)
    const liveState = useWorkspaceStore.getState();
    const scopedFromStore = resolveScopedIntentAgents(
      hostWideAgents,
      liveState.threads,
      liveState.selectedWorkspaceId,
      liveState.workspaces,
    );
    expect(scopedFromStore.map((a) => a.rawId)).toEqual(['a_ws_a_miner']);

    const html = renderToStaticMarkup(
      <IntentWorkflowPanel
        agents={hostWideAgents}
        selectedWorkspaceId={liveState.selectedWorkspaceId}
        workspaces={liveState.workspaces}
        threads={liveState.threads}
        initialIntent="挖掘市场用户痛点与竞品机会"
        onApply={() => {}}
      />,
    );

    expect(html).toContain('空间A调研员');
    expect(html).not.toContain('空间B商业分析');
    expect(html).not.toContain('空间B产品经理');
    expect(html).toContain('data-testid="intent-unmatched-tip"');
  });
});
