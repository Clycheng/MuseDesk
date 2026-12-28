import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildStarterTeamCreatePayload,
  shouldShowStarterTeamWizard,
  StarterTeamWizard,
} from '@/features/onboarding/StarterTeamWizard';
import type { Host } from '@/types/musedesk';

const hostWithEngine: Host = {
  id: 'h1',
  name: 'Mac Studio',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {
    Codex: { installed: true, logged: true, account: 'dev@musedesk.cc' },
  },
  usage: {},
};

const hostWithoutEngine: Host = {
  ...hostWithEngine,
  engines: {
    Codex: { installed: true, logged: false, account: '' },
  },
};

describe('StarterTeamWizard gating, payload builder, and engine/error states (AC-3)', () => {
  it('enforces all 5 gating scenarios so existing users and syncing/offline hosts are never interrupted', () => {
    // 1. Fresh online host with 0 agents & 0 groups -> SHOW
    expect(
      shouldShowStarterTeamWizard({
        hostStatus: 'online',
        wsStatus: 'connected',
        probingEngines: false,
        totalHostAgents: 0,
        totalHostGroups: 0,
        skipped: false,
      }),
    ).toBe(true);

    // 2. Existing user with >= 1 agent (even if current workspace is empty) -> NEVER SHOW
    expect(
      shouldShowStarterTeamWizard({
        hostStatus: 'online',
        wsStatus: 'connected',
        probingEngines: false,
        totalHostAgents: 1,
        totalHostGroups: 0,
        skipped: false,
      }),
    ).toBe(false);

    // 3. Existing user with >= 1 group -> NEVER SHOW
    expect(
      shouldShowStarterTeamWizard({
        hostStatus: 'online',
        wsStatus: 'connected',
        probingEngines: false,
        totalHostAgents: 0,
        totalHostGroups: 1,
        skipped: false,
      }),
    ).toBe(false);

    // 4. Probing engines / initial host.state sync in progress -> DO NOT FLASH
    expect(
      shouldShowStarterTeamWizard({
        hostStatus: 'online',
        wsStatus: 'connected',
        probingEngines: true,
        totalHostAgents: 0,
        totalHostGroups: 0,
        skipped: false,
      }),
    ).toBe(false);

    // 5. Offline host, disconnected WS, or user clicked skip -> DO NOT SHOW
    expect(
      shouldShowStarterTeamWizard({
        hostStatus: 'offline',
        wsStatus: 'connected',
        probingEngines: false,
        totalHostAgents: 0,
        totalHostGroups: 0,
        skipped: false,
      }),
    ).toBe(false);
    expect(
      shouldShowStarterTeamWizard({
        hostStatus: 'online',
        wsStatus: 'connecting',
        probingEngines: false,
        totalHostAgents: 0,
        totalHostGroups: 0,
        skipped: false,
      }),
    ).toBe(false);
    expect(
      shouldShowStarterTeamWizard({
        hostStatus: 'online',
        wsStatus: 'connected',
        probingEngines: false,
        totalHostAgents: 0,
        totalHostGroups: 0,
        skipped: true,
      }),
    ).toBe(false);
  });

  it('builds group.create + autoHirePresets payloads accurately for both starter presets', () => {
    const contentPayload = buildStarterTeamCreatePayload({
      templateId: 'tpl-content-studio',
      existingAgents: [],
      locale: 'zh-CN',
      workspacePath: '/Users/dev/project',
    });
    expect(contentPayload).not.toBeNull();
    expect(contentPayload?.finalName).toBe('商业决策与内容组');
    expect(contentPayload?.workspacePath).toBe('/Users/dev/project');
    expect(contentPayload?.workflow.templateId).toBe('tpl-content-studio');
    expect(contentPayload?.workflow.gateMode).toBe('checkpoint');
    expect(contentPayload?.workflow.steps).toHaveLength(3);
    expect(contentPayload?.autoHirePresets.map((p) => p.presetId)).toEqual([
      'preset-sunian',
      'preset-linyue',
      'preset-guyan',
    ]);

    const devPayload = buildStarterTeamCreatePayload({
      templateId: 'tpl-dev-delivery',
      existingAgents: [],
      locale: 'zh-CN',
    });
    expect(devPayload).not.toBeNull();
    expect(devPayload?.finalName).toBe('全栈研发交付组');
    expect(devPayload?.workflow.templateId).toBe('tpl-dev-delivery');
    expect(devPayload?.workflow.gateMode).toBe('checkpoint');
    expect(devPayload?.workflow.steps).toHaveLength(4);
    expect(devPayload?.autoHirePresets.map((p) => p.presetId)).toEqual([
      'preset-xuzhi',
      'preset-zhouhang',
      'preset-chenmo',
    ]);
  });

  it('disables launch and exposes engine config guide when no engine is ready, and handles creatingGroup + error state', () => {
    const noEngineHtml = renderToStaticMarkup(
      <StarterTeamWizard
        activeHost={hostWithoutEngine}
        hostAgents={[]}
        activeWorkspace={null}
        archiveStats={{ sessionCount: 0, docCount: 0, workspaceCount: 0, adoptedCount: 0, byEngine: {} }}
        creatingGroup={false}
        createGroupError={null}
        onCreateGroup={() => true}
        onClearCreateGroupError={() => {}}
        onOpenEngines={() => {}}
        onOpenArchive={() => {}}
        onSkipToManual={() => {}}
      />,
    );
    expect(noEngineHtml).toContain('data-testid="starter-no-engine-notice"');
    expect(noEngineHtml).toContain('data-testid="starter-open-engines-btn"');
    expect(noEngineHtml).toMatch(/data-testid="starter-launch-btn"[^>]*disabled/);

    const busyErrorHtml = renderToStaticMarkup(
      <StarterTeamWizard
        activeHost={hostWithEngine}
        hostAgents={[]}
        activeWorkspace={null}
        archiveStats={{ sessionCount: 4, docCount: 2, workspaceCount: 1, adoptedCount: 0, byEngine: {} }}
        creatingGroup
        createGroupError="主机连接已断开，请重试"
        onCreateGroup={() => true}
        onClearCreateGroupError={() => {}}
        onOpenEngines={() => {}}
        onOpenArchive={() => {}}
        onSkipToManual={() => {}}
      />,
    );
    expect(busyErrorHtml).not.toContain('data-testid="starter-no-engine-notice"');
    expect(busyErrorHtml).toContain('data-testid="starter-create-error"');
    expect(busyErrorHtml).toContain('主机连接已断开，请重试');
    expect(busyErrorHtml).toContain('data-testid="starter-open-archive-btn"');
    expect(busyErrorHtml).toMatch(/data-testid="starter-launch-btn"[^>]*disabled/);
    expect(busyErrorHtml).toContain('aria-busy="true"');
  });
});
