import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIntentWorkflowDraft,
  INTENT_WORKFLOW_EXAMPLES,
  type IntentAgentCandidate,
} from '../src/intentWorkflow.ts';

test('INTENT_WORKFLOW_EXAMPLES provides crisp clickable presets across key business domains', () => {
  assert.ok(INTENT_WORKFLOW_EXAMPLES.length >= 4);
  const scenarioIds = INTENT_WORKFLOW_EXAMPLES.map((ex) => ex.scenarioId);
  assert.ok(scenarioIds.includes('market-pain-research'));
  assert.ok(scenarioIds.includes('short-video-remake'));
  assert.ok(scenarioIds.includes('software-delivery'));
  assert.ok(scenarioIds.includes('content-growth'));
});

test('handles empty or whitespace input gracefully with generic fallback pipeline', () => {
  const draft = buildIntentWorkflowDraft('   ', []);
  assert.equal(draft.scenarioId, 'generic-goal');
  assert.equal(draft.workflowMode, 'workflow');
  assert.equal(draft.groupName, '自定义业务协作组');
  assert.equal(draft.steps.length, 3);
  assert.deepEqual(
    draft.steps.map((s) => s.title),
    ['信息梳理与方案拆解', '核心执行与产出', '质量复核与交付汇总'],
  );
  assert.deepEqual(draft.matchedAgentIds, []);
  assert.equal(draft.leadAgentId, null);
  assert.equal(draft.unmatchedRoles.length, 3);
});

test('matches market pain & competitor research intent and recommends market-pain-miner skills', () => {
  const workspaceAgents: IntentAgentCandidate[] = [
    {
      id: 'a_miner',
      name: '林深',
      role: '市场调研员',
      summary: '擅长从 Reddit、小红书挖掘用户痛点与付费信号',
      skills: ['market-pain-miner'],
    },
    {
      id: 'a_biz',
      name: '苏明',
      role: '竞品与商业分析师',
      summary: '擅长竞品定价拆解与商业论证',
      skills: ['market-research'],
    },
    {
      id: 'a_pm',
      name: '许知',
      role: '产品规划经理',
      summary: '负责 PRD 规划与方案评审',
      skills: ['prd-spec-writer'],
    },
  ];

  const draft = buildIntentWorkflowDraft('帮我调研跨境电商选品的真实用户痛点和竞品短板', workspaceAgents);
  assert.equal(draft.scenarioId, 'market-pain-research');
  assert.equal(draft.workflowMode, 'workflow');
  assert.deepEqual(
    draft.steps.map((s) => s.title),
    ['痛点情报挖掘', '机会筛选与商业论证', '验证方案与落地排期'],
  );
  assert.ok(draft.recommendedSkillIds.includes('market-pain-miner'));
  assert.ok(draft.recommendedSkillIds.includes('market-research'));
  assert.ok(draft.recommendedSkillIds.includes('competitor-analysis'));
  assert.deepEqual(draft.matchedAgentIds, ['a_miner', 'a_biz', 'a_pm']);
  assert.equal(draft.leadAgentId, 'a_miner');
  assert.deepEqual(draft.unmatchedRoles, []);
});

test('matches all 5 domain pipelines deterministically', () => {
  const videoDraft = buildIntentWorkflowDraft('抖音和小红书短视频爆款拆片复刻', []);
  assert.equal(videoDraft.scenarioId, 'short-video-remake');
  assert.deepEqual(
    videoDraft.steps.map((s) => s.title),
    ['爆款链接抓取与拉片拆解', '分镜脚本与素材清单', '成片复刻与质检'],
  );

  const devDraft = buildIntentWorkflowDraft('开发一个官网功能并完成测试上线，顺便修 bug', []);
  assert.equal(devDraft.scenarioId, 'software-delivery');
  assert.deepEqual(
    devDraft.steps.map((s) => s.title),
    ['需求与边界确认', '编码实现', '代码审查', '独立测试验收'],
  );

  const growthDraft = buildIntentWorkflowDraft('搭建公众号选题、文案增长与 SEO 获客运营流水线', []);
  assert.equal(growthDraft.scenarioId, 'content-growth');
  assert.deepEqual(
    growthDraft.steps.map((s) => s.title),
    ['选题与受众痛点定位', '内容起草与视觉包装', '分发复盘与转化优化'],
  );

  const supportDraft = buildIntentWorkflowDraft('处理售后客服工单并跟进高意向销售客户线索', []);
  assert.equal(supportDraft.scenarioId, 'customer-sales-support');
  assert.deepEqual(
    supportDraft.steps.map((s) => s.title),
    ['问题归类与事实核查', '方案拟定与回复起草', '根因沉淀与复盘'],
  );
});

test('derives concise group name and 3-step pipeline for custom generic intent', () => {
  const draft = buildIntentWorkflowDraft('帮我整理季度财务报销票据并汇总审计材料', []);
  assert.equal(draft.scenarioId, 'generic-goal');
  assert.equal(draft.steps.length, 3);
  assert.ok(draft.groupName.includes('整理季度财务报销'));
  assert.ok(draft.groupName.length <= 20);
  assert.ok(draft.steps[0].prompt.includes('整理季度财务报销票据'));
});

test('strictly scopes matching to caller workspace candidates, excludes platform admin, and reports unmatched roles', () => {
  const wsACandidates: IntentAgentCandidate[] = [
    {
      id: 'a_admin',
      name: '平台秘书',
      role: '产品规划与研发统筹',
      skills: ['prd-spec-writer', 'code-review-guard'],
      isPlatformAdmin: true,
    },
    {
      id: 'a_dev_ws_a',
      name: '周衡',
      role: '全栈研发工程师',
      summary: '负责核心编码实现',
      skills: ['code-review-guard'],
      workspace: '/proj/ws-a',
    },
  ];

  const draft = buildIntentWorkflowDraft('研发新模块并完成测试上线', wsACandidates);
  assert.equal(draft.scenarioId, 'software-delivery');
  assert.ok(!draft.matchedAgentIds.includes('a_admin'), 'platform admin must never be auto-assigned as a workflow worker');
  assert.ok(draft.matchedAgentIds.includes('a_dev_ws_a'));
  assert.equal(draft.leadAgentId, 'a_dev_ws_a');
  assert.ok(draft.unmatchedRoles.includes('产品经理'));
  assert.ok(draft.unmatchedRoles.includes('测试工程师'));
});
