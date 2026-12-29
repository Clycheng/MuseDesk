import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeEmployeeShareCode } from '@musedesk/core';
import { parseAndValidateTeamBundle } from '@/features/workspace/teamBundleSchema';
import { WorkspaceToolsMenu } from '@/features/workspace/WorkspaceToolsMenu';
import { hostWS } from '@/lib/ws';
import type { Agent, Host, Thread } from '@/types/musedesk';
import {
  buildHubEmployeeBundle,
  buildHubRecipeBundle,
  CURATED_EMPLOYEES,
  getMissingOfficialSkills,
  HUB_SQUAD_RECIPES,
} from './hubCatalog';
import {
  buildHubShareBundle,
  encodeHubShareCode,
  HUB_SHARE_MAX_BYTES,
  HUB_SHARE_PREFIX,
  parseHubImportInput,
  redactHubBundleSecrets,
  scanHubBundleSecrets,
} from './hubShareCode';
import { canOpenHubForHost, dispatchHubBundleImport, filterHubEmployees, HubModal } from './HubModal';

function makeHost(accessRole: 'owner' | 'member' = 'owner'): Host {
  return {
    id: 'h_hub_1',
    name: 'Test Mac',
    kind: 'mac',
    os: 'macOS',
    arch: 'arm64',
    status: 'online',
    accessRole,
    engines: { Claude: { installed: true, logged: true, account: 'owner' } },
    usage: {},
  };
}

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'a_1',
    rawId: 'a_1',
    hostId: 'h_hub_1',
    name: '主笔',
    role: '内容主笔',
    engine: 'Claude',
    workspace: '/Users/alice/private/repo',
    grad: 1,
    status: 'idle',
    permissionMode: 'auto',
    isPlatformAdmin: true,
    trustedRelayTargets: ['g_secret'],
    profile: {
      summary: '安全测试摘要',
      instructions: '先给结论再给细节',
      boundSkills: ['social-copywriting', '../etc/passwd'],
    },
    ...overrides,
  };
}

function makeGroup(): Thread {
  return {
    id: 'g_1',
    rawId: 'g_1',
    hostId: 'h_hub_1',
    type: 'group',
    name: '测试群',
    agentId: '',
    members: ['a_1', 'a_2'],
    lead: 'a_1',
    workspace: '/Users/alice/private/repo',
    workspaceId: 'ws_alpha',
    writer: null,
    typing: [],
    messages: [{ id: 'm1', from: 'user', text: 'SECRET_CHAT_LOG', ts: 1 }],
    changes: 0,
  };
}

describe('US-03H2 + US-03P2 + US-03O3 Hub catalog & 3-format share codes (AC-1, AC-4)', () => {
  it('converts all 8 curated employees and 7 squad recipes (including hub-ideas-inbox & hub-startup-validation) into valid ask-mode TeamBundles', () => {
    expect(CURATED_EMPLOYEES).toHaveLength(8);
    expect(HUB_SQUAD_RECIPES).toHaveLength(7);

    const recipeIds = HUB_SQUAD_RECIPES.map((r) => r.recipeId);
    expect(recipeIds).toContain('hub-short-video-remake');
    expect(recipeIds).toContain('hub-market-pain-radar');
    expect(recipeIds).toContain('hub-ideas-inbox');
    expect(recipeIds).toContain('hub-startup-validation');

    const officialSkillSet = new Set([
      'business-email', 'code-review-guard', 'contract-review', 'decision-memo',
      'doc-structuring', 'editorial-critique', 'interview-prep', 'market-pain-miner',
      'market-research', 'meeting-minutes', 'plain-tone-polish', 'prd-spec-writer',
      'proposal-audit', 'short-video-deconstruct', 'short-video-fetch', 'social-copywriting',
      'spreadsheet-insights', 'weekly-report',
    ]);
    const ideasInbox = HUB_SQUAD_RECIPES.find((r) => r.recipeId === 'hub-ideas-inbox');
    expect(ideasInbox).toBeDefined();
    expect(ideasInbox?.category).toBe('office');
    expect(ideasInbox?.maxBounces).toBe(2);
    expect(ideasInbox?.members).toHaveLength(3);
    expect(ideasInbox?.steps).toHaveLength(3);
    expect(ideasInbox?.steps[2].isReviewStep).toBe(true);
    expect(ideasInbox?.steps[2].rejectTargetStepIndex).toBe(1);
    expect(getMissingOfficialSkills(ideasInbox?.skillIds ?? [], officialSkillSet)).toEqual([]);
    for (const member of ideasInbox?.members ?? []) {
      expect(getMissingOfficialSkills(member.boundSkills, officialSkillSet)).toEqual([]);
    }

    const startupVal = HUB_SQUAD_RECIPES.find((r) => r.recipeId === 'hub-startup-validation');
    expect(startupVal).toBeDefined();
    expect(startupVal?.category).toBe('research');
    expect(startupVal?.maxBounces).toBe(2);
    expect(startupVal?.members).toHaveLength(4);
    expect(startupVal?.steps).toHaveLength(4);
    expect(startupVal?.steps[3].isReviewStep).toBe(true);
    expect(startupVal?.steps[3].rejectTargetStepIndex).toBe(2);
    expect(startupVal?.skillIds).toContain('market-pain-miner');
    expect(getMissingOfficialSkills(startupVal?.skillIds ?? [], officialSkillSet)).toEqual([]);
    for (const member of startupVal?.members ?? []) {
      expect(getMissingOfficialSkills(member.boundSkills, officialSkillSet)).toEqual([]);
    }

    for (const emp of CURATED_EMPLOYEES) {
      const bundle = buildHubEmployeeBundle(emp, 'zh-CN');
      const res = parseAndValidateTeamBundle(JSON.stringify(bundle));
      expect(res.ok).toBe(true);
      expect(bundle.agents).toHaveLength(1);
      expect(bundle.groups).toHaveLength(0);
      expect(bundle.agents[0].permissionMode).toBe('ask');
    }

    for (const recipe of HUB_SQUAD_RECIPES) {
      const bundle = buildHubRecipeBundle(recipe, 'zh-CN');
      const res = parseAndValidateTeamBundle(JSON.stringify(bundle));
      expect(res.ok).toBe(true);
      expect(bundle.groups).toHaveLength(1);
      expect(bundle.agents.every((a) => a.permissionMode === 'ask')).toBe(true);
    }

    const missing = getMissingOfficialSkills(
      ['short-video-fetch', 'short-video-deconstruct', 'social-copywriting'],
      new Set(['social-copywriting']),
    );
    expect(missing).toEqual(['short-video-fetch', 'short-video-deconstruct']);
  });

  it('round-trips MUSEDESK-HUB-V1 share codes, rejects tampering/truncation/>32KB, and parses all 3 formats', () => {
    const recipe = HUB_SQUAD_RECIPES.find((r) => r.recipeId === 'hub-short-video-remake')!;
    const bundle = buildHubRecipeBundle(recipe, 'zh-CN');

    // 1) HUB-V1 round-trip
    const encoded = encodeHubShareCode(bundle);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(encoded.code.startsWith(HUB_SHARE_PREFIX)).toBe(true);
    expect(encoded.byteLength).toBeLessThanOrEqual(HUB_SHARE_MAX_BYTES);

    const decodedHub = parseHubImportInput(encoded.code);
    expect(decodedHub.ok).toBe(true);
    if (decodedHub.ok) {
      expect(decodedHub.format).toBe('hub_code');
      expect(decodedHub.bundle.bundleName).toBe('短视频拆解与爆款复刻组');
      expect(decodedHub.bundle.agents).toHaveLength(3);
      expect(decodedHub.bundle.groups).toHaveLength(1);
    }

    // Tampered checksum / truncated payload rejected
    const tampered = `${encoded.code.slice(0, -4)}AAAA`;
    expect(parseHubImportInput(tampered).ok).toBe(false);
    expect(parseHubImportInput(encoded.code.slice(0, 40)).ok).toBe(false);

    // > 32 KB rejected on both encode & decode
    const hugeBundle = {
      ...bundle,
      agents: bundle.agents.map((a, idx) =>
        idx === 0 ? { ...a, profile: { ...a.profile, instructions: '长'.repeat(20_000) } } : a,
      ),
    };
    expect(encodeHubShareCode(hugeBundle).ok).toBe(false);
    expect(parseHubImportInput(`${HUB_SHARE_PREFIX}00000000.${'A'.repeat(HUB_SHARE_MAX_BYTES + 64)}`).ok).toBe(false);

    // 2) MUSEDESK-EMP-V1 lossless conversion
    const empCode = encodeEmployeeShareCode({
      v: 1,
      name: '外援文案',
      role: '口播手',
      grad: 2,
      summary: '专写前 3 秒钩子',
      strengths: ['口播'],
      redLines: ['不写废话'],
      instructions: '只写干货',
      examplePrompts: ['写一条 30 秒口播'],
      greeting: '你好',
      officialSkills: ['social-copywriting'],
    });
    const decodedEmp = parseHubImportInput(empCode);
    expect(decodedEmp.ok).toBe(true);
    if (decodedEmp.ok) {
      expect(decodedEmp.format).toBe('emp_code');
      expect(decodedEmp.bundle.agents).toHaveLength(1);
      expect(decodedEmp.bundle.agents[0].name).toBe('外援文案');
      expect(decodedEmp.bundle.agents[0].permissionMode).toBe('ask');
      expect(decodedEmp.bundle.agents[0].profile?.boundSkills).toEqual(['social-copywriting']);
    }

    // 3) Raw JSON with permissionMode: "auto" safely downgraded to "ask"
    const rawAutoJson = JSON.stringify({
      ...bundle,
      agents: bundle.agents.map((a, idx) => (idx === 0 ? { ...a, permissionMode: 'auto' } : a)),
    });
    const decodedJson = parseHubImportInput(rawAutoJson);
    expect(decodedJson.ok).toBe(true);
    if (decodedJson.ok) {
      expect(decodedJson.format).toBe('json');
      expect(decodedJson.downgradedCount).toBe(1);
      expect(decodedJson.bundle.agents[0].permissionMode).toBe('ask');
      expect(decodedJson.warnings.some((w) => w.includes('降级为手动审批'))).toBe(true);
    }
  });

  it('blocks export when extended secrets or local paths are present and succeeds cleanly after one-click redaction', () => {
    const leakyAgent = makeAgent({
      profile: {
        summary: 'Key sk-secret1234567890 & mdt_token1234567890 & AIzaSyA12345678901234567890',
        instructions: 'Slack xoxb-123456789-abcdef & GitHub gho_1234567890abcd in /Users/alice/secret/env',
        boundSkills: ['social-copywriting'],
      },
    });
    const dirtyBundle = buildHubShareBundle({
      bundleName: '含密钥班底',
      agents: [leakyAgent, makeAgent({ id: 'a_2', name: '审稿' })],
      groups: [makeGroup()],
    });

    const findings = scanHubBundleSecrets(dirtyBundle);
    expect(findings.length).toBeGreaterThanOrEqual(6);
    expect(encodeHubShareCode(dirtyBundle).ok).toBe(false);

    const cleanBundle = redactHubBundleSecrets(dirtyBundle);
    expect(scanHubBundleSecrets(cleanBundle)).toHaveLength(0);
    const encoded = encodeHubShareCode(cleanBundle);
    expect(encoded.ok).toBe(true);
    if (encoded.ok) {
      const parsed = parseHubImportInput(encoded.code);
      expect(parsed.ok).toBe(true);
      const serialized = JSON.stringify(cleanBundle);
      expect(serialized).not.toContain('sk-secret');
      expect(serialized).not.toContain('mdt_token');
      expect(serialized).not.toContain('AIzaSy');
      expect(serialized).not.toContain('xoxb-');
      expect(serialized).not.toContain('gho_');
      expect(serialized).not.toContain('/Users/alice');
      expect(serialized).not.toContain('SECRET_CHAT_LOG');
    }
  });
});

describe('US-03H2 Hub modal rendering, double-click lock & member isolation (AC-2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('filters employees by category/search, sends team.bundle.import to target workspaceId, and enforces double-click lock', () => {
    expect(filterHubEmployees('writing', '', 'zh-CN').every((e) => e.category === 'writing')).toBe(true);
    expect(filterHubEmployees('all', '周航', 'zh-CN').map((e) => e.presetId)).toEqual(['preset-zhouhang']);

    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const ownerHost = makeHost('owner');
    const bundle = buildHubEmployeeBundle(CURATED_EMPLOYEES[0], 'zh-CN');

    // First click dispatches team.bundle.import to exact workspaceId
    expect(dispatchHubBundleImport({ host: ownerHost, hostOnline: true, workspaceId: 'ws_alpha', bundle, importingKey: null })).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy).toHaveBeenCalledWith('team.bundle.import', '', '', { workspaceId: 'ws_alpha', bundle });

    // Second click while locked (importingKey !== null) MUST be blocked
    expect(dispatchHubBundleImport({ host: ownerHost, hostOnline: true, workspaceId: 'ws_alpha', bundle, importingKey: 'preset-xuzhi' })).toBe(false);
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('renders HubModal for owners and completely hides/blocks Hub UI & imports for shared member hosts', () => {
    const ownerHost = makeHost('owner');
    const memberHost = makeHost('member');
    const ownerHtml = renderToStaticMarkup(
      <HubModal
        open
        onClose={() => {}}
        host={ownerHost}
        hostOnline
        workspaceId="ws_alpha"
        workspaceName="核心增长空间"
        workspaceColor="#10b981"
        agents={[makeAgent()]}
        groups={[makeGroup()]}
      />,
    );
    expect(ownerHtml).toContain('data-testid="hub-modal"');
    expect(ownerHtml).toContain('核心增长空间');
    expect(ownerHtml).toContain('data-testid="hub-tab-employees"');
    expect(ownerHtml).toContain('data-testid="hub-tab-squads"');
    expect(ownerHtml).toContain('data-testid="hub-tab-share"');
    expect(ownerHtml).toContain('(8)');
    expect(ownerHtml).toContain('(7)');

    // Member host: HubModal renders empty, canOpenHubForHost=false, dispatchHubBundleImport blocked with 0 WS calls
    expect(canOpenHubForHost(memberHost)).toBe(false);
    const memberModalHtml = renderToStaticMarkup(
      <HubModal
        open
        onClose={() => {}}
        host={memberHost}
        hostOnline
        workspaceId="ws_alpha"
        workspaceName="核心增长空间"
        agents={[]}
        groups={[]}
      />,
    );
    expect(memberModalHtml).toBe('');

    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const bundle = buildHubEmployeeBundle(CURATED_EMPLOYEES[0], 'zh-CN');
    expect(dispatchHubBundleImport({ host: memberHost, hostOnline: true, workspaceId: 'ws_alpha', bundle, importingKey: null })).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();

    // WorkspaceToolsMenu must not include Hub entry or modal for member hosts
    const memberMenuHtml = renderToStaticMarkup(
      <WorkspaceToolsMenu
        host={memberHost}
        topbarWorkspace={{ id: 'ws_alpha', name: '核心增长空间', rootPath: '/ws/alpha', sessionCount: 0, docCount: 0, lastActiveAt: 0 }}
        workspaces={[]}
        agents={[]}
        threads={[]}
      />,
    );
    expect(memberMenuHtml).not.toContain('menu-open-hub');
    expect(memberMenuHtml).not.toContain('hub-modal');
  });
});
