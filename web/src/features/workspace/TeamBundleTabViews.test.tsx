import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Agent, Thread } from '@/types/musedesk';
import { TeamBundleExportTab, TeamBundleImportTab } from './TeamBundleTabViews';
import { buildSanitizedTeamBundle, parseAndValidateTeamBundle } from './teamBundleSchema';

const noop = () => {};

function makeAgent(id: string, name: string, role = '产品'): Agent {
  return {
    id,
    rawId: id,
    hostId: 'h1',
    name,
    role,
    engine: 'codex',
    grad: 1,
    status: 'idle',
    workspace: '/tmp/ws',
    permissionMode: 'ask',
  };
}

function makeGroup(id: string, name: string): Thread {
  return {
    id,
    rawId: id,
    type: 'group',
    hostId: 'h1',
    name,
    agentId: '',
    members: ['a1', 'a2'],
    lead: 'a1',
    workspace: '/tmp/ws',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
    workflow: {
      gateMode: 'checkpoint',
      status: 'running',
      currentStepIndex: 0,
      maxBounces: 2,
      activeRound: 1,
      updatedAt: 1700000000000,
      steps: [
        { stepId: 's1', title: '拆需求', agentId: 'a1', isReviewStep: false, status: 'pending', bounceCount: 0, deliverables: [] },
        { stepId: 's2', title: '开发', agentId: 'a2', isReviewStep: false, status: 'pending', bounceCount: 0, deliverables: [] },
      ],
    },
  };
}

describe('TeamBundleTabViews (pure Node renderToStaticMarkup)', () => {
  it('renders TeamBundleExportTab counts, secret warning/redact button, and disables actions when 0 agents', () => {
    const agents = [makeAgent('a1', '阿明', '架构'), makeAgent('a2', '小红', '前端')];
    const groups = [makeGroup('g1', '核心研发群')];

    const withWarningHtml = renderToStaticMarkup(
      <TeamBundleExportTab
        bundleName="研发铁军"
        onChangeBundleName={noop}
        description="双泳道"
        onChangeDescription={noop}
        agents={agents}
        selectedAgentIds={['a1']}
        onToggleAgent={noop}
        groups={groups}
        selectedGroupIds={['g1']}
        onToggleGroup={noop}
        includeRules={false}
        onChangeIncludeRules={noop}
        secretFindings={[{ field: 'agents[0].profile.instructions', kind: 'api_key', sample: 'sk-1234567890' }]}
        onRedact={noop}
        exportAgentCount={1}
        copied={false}
        onCopyJson={noop}
        onDownloadJson={noop}
      />,
    );
    expect(withWarningHtml).toMatch(/1\/2/);
    expect(withWarningHtml).toMatch(/1\/1/);
    expect(withWarningHtml).toContain('核心研发群 (2步)');
    expect(withWarningHtml).toContain('data-testid="bundle-include-rules"');
    expect(withWarningHtml).toContain('data-testid="bundle-secret-warning"');
    expect(withWarningHtml).toContain('data-testid="bundle-redact-btn"');
    expect(withWarningHtml).toContain('Detected 1 possible secrets');
    expect(withWarningHtml).not.toMatch(/data-testid="bundle-copy-btn"[^>]*\bdisabled=""/);

    const emptySelectedHtml = renderToStaticMarkup(
      <TeamBundleExportTab
        bundleName="空选"
        onChangeBundleName={noop}
        description=""
        onChangeDescription={noop}
        agents={agents}
        selectedAgentIds={[]}
        onToggleAgent={noop}
        groups={[]}
        selectedGroupIds={[]}
        onToggleGroup={noop}
        includeRules={true}
        onChangeIncludeRules={noop}
        secretFindings={[]}
        onRedact={noop}
        exportAgentCount={0}
        copied={true}
        onCopyJson={noop}
        onDownloadJson={noop}
      />,
    );
    expect(emptySelectedHtml).not.toContain('data-testid="bundle-secret-warning"');
    expect(emptySelectedHtml).toMatch(/data-testid="bundle-copy-btn"[^>]*\bdisabled=""/);
    expect(emptySelectedHtml).toMatch(/data-testid="bundle-download-btn"[^>]*\bdisabled=""/);
    expect(emptySelectedHtml).toMatch(/Copied|已复制 JSON/);
  });

  it('renders TeamBundleImportTab invalid JSON, valid preview, offline submit lock, success and warnings', () => {
    const invalidHtml = renderToStaticMarkup(
      <TeamBundleImportTab
        importJson="{bad json"
        onChangeImportJson={noop}
        onFileUpload={noop}
        validation={parseAndValidateTeamBundle('{bad json')}
        workspaceName="空间A"
        readyEngines={[]}
        targetEngine=""
        onChangeTargetEngine={noop}
        importError={null}
        importResult={null}
        importing={false}
        hostOnline={true}
        onImport={noop}
      />,
    );
    expect(invalidHtml).toContain('data-testid="bundle-import-invalid"');
    expect(invalidHtml).not.toContain('data-testid="bundle-import-preview"');
    expect(invalidHtml).toMatch(/data-testid="bundle-import-submit-btn"[^>]*\bdisabled=""/);

    const bundle = buildSanitizedTeamBundle({
      bundleName: '增长突击队',
      description: '标准配置',
      agents: [makeAgent('a1', '阿明'), makeAgent('a2', '小红')],
      groups: [makeGroup('g1', '增长群')],
    });
    const validJson = JSON.stringify(bundle);
    const validOfflineHtml = renderToStaticMarkup(
      <TeamBundleImportTab
        importJson={validJson}
        onChangeImportJson={noop}
        onFileUpload={noop}
        validation={parseAndValidateTeamBundle(validJson)}
        workspaceName="空间B"
        readyEngines={[{ engine: 'codex', displayName: 'Codex' }]}
        targetEngine="codex"
        onChangeTargetEngine={noop}
        importError="临时网络抖动"
        importResult={{
          createdAgentIds: ['na1', 'na2'],
          createdGroupIds: ['ng1'],
          importedRuleCount: 3,
          warnings: ['技能 foo 未安装已跳过', '引擎自动回退 Codex'],
        }}
        importing={false}
        hostOnline={false}
        onImport={noop}
      />,
    );
    expect(validOfflineHtml).toContain('data-testid="bundle-import-preview"');
    expect(validOfflineHtml).toContain('增长突击队');
    expect(validOfflineHtml).toContain('空间B');
    expect(validOfflineHtml).toContain('Codex');
    expect(validOfflineHtml).toMatch(/data-testid="bundle-import-submit-btn"[^>]*\bdisabled=""/);
    expect(validOfflineHtml).toContain('临时网络抖动');
    expect(validOfflineHtml).toContain('data-testid="bundle-import-success"');
    expect(validOfflineHtml).toMatch(/Import succeeded|导入成功：新建 2 位成员、1 个群聊、3 条空间规矩/);
    expect(validOfflineHtml).toContain('技能 foo 未安装已跳过；引擎自动回退 Codex');
  });
});
