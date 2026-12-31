import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import { GenesisTheaterStage, type GenesisTheaterStageProps } from './GenesisTheaterStage';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

function buildBaseProps(overrides: Partial<GenesisTheaterStageProps> = {}): GenesisTheaterStageProps {
  return {
    session: {
      genesisId: 'g-test-1',
      hostId: 'h-1',
      mode: 'create',
      status: 'running',
      act: 'act2_skills',
      progress: 64,
      startedAt: 1_700_000_000_000,
      elapsedMs: 18_000,
      minimized: false,
      prompt: 'Build a security-focused code reviewer for Go & TypeScript',
      identity: {
        name: 'Audit Guard',
        role: 'Security Reviewer',
        summary: 'Reviews diffs for auth and workspace isolation issues',
        strengths: ['Boundary auditing', 'SQL isolation'],
        redLines: ['Never bypass auth', 'Verify SQL boundaries', 'Keep secrets local'],
        instructions: 'Audit every diff against security invariants.',
        greeting: 'Ready to audit your changes.',
        examplePrompts: ['Review this PR diff'],
        grad: 2,
      },
      matchedOfficialSkillIds: ['code-review-guard'],
      customSkill: {
        skillId: 'audit-guard-custom',
        displayName: 'Zero-Trust Diff Audit',
        description: 'Audits every diff for ownership and tenant boundaries',
        markdown: '## Checklist\n- Check ownership',
      },
      rehearsal: {
        challenge: 'Spot a cross-workspace DB read',
        blindSpot: 'Unscoped fallback queries when workspaceId is empty',
        reinforcedRule: 'Always scope queries by workspace_id',
      },
      act1Done: true,
      act2Done: true,
      act3Done: true,
    } satisfies GenesisSessionView,
    prompt: 'Build a security-focused code reviewer for Go & TypeScript',
    pendingFiles: [{ id: 'f1', name: 'security-policy.md', size: 1024, ext: '.md', file: {} as File }],
    selectedPreset: null,
    host: {
      id: 'h-1',
      name: 'Mac mini',
      kind: 'mac',
      os: 'macOS',
      arch: 'arm64',
      status: 'online',
      nodeVersion: '0.5.9',
      engines: {},
      usage: {},
    },
    uiMode: 'geek',
    variant: 'modal',
    convergingStep: 0,
    elapsedSec: 18,
    reducedMotion: true,
    cancelConfirmOpen: false,
    canOnlineUpgrade: false,
    dismissedInProgressGid: '',
    onRequestCancel: NOOP,
    onConfirmCancel: NOOP,
    onDismissCancel: NOOP,
    onMinimize: NOOP,
    onRetry: NOOP,
    onBackToBrowse: NOOP,
    onOpenEngines: NOOP,
    onOpenWizard: NOOP,
    onTriggerNodeUpgrade: NOOP,
    onResumeInProgress: NOOP,
    resolveSkillTitle: (id) => `Skill:${id}`,
    ...overrides,
  };
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 7X: GenesisTheaterStage decomposition & 5 dead legacy files purge', () => {
  it('renders running create stage with astral core, keyword stream, 3 artifact slots, and cancel confirmation testids', () => {
    useI18nStore.setState({ locale: 'en' });
    const html = renderToStaticMarkup(<GenesisTheaterStage {...buildBaseProps({ cancelConfirmOpen: true })} />);

    for (const testId of [
      'genesis-stage',
      'genesis-bg-btn',
      'genesis-cancel-btn',
      'genesis-confirm-cancel',
      'genesis-keyword-stream',
      'genesis-astral-core',
      'genesis-artifact-dock',
      'genesis-slot-identity',
      'genesis-slot-skills',
      'genesis-slot-rehearsal',
    ]) {
      expect(html).toContain(`data-testid="${testId}"`);
    }

    expect(html).toContain('data-identity-locked="true"');
    expect(html).toContain('Audit Guard');
    expect(html).toContain('Skill:code-review-guard');
    expect(html).toContain('Zero-Trust Diff Audit');
    expect(html).toContain('Pre-Hire Check Passed');
  });

  it('omits rehearsal slot in specialize mode while preserving identity and skills slots', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const base = buildBaseProps();
    const html = renderToStaticMarkup(
      <GenesisTheaterStage
        {...base}
        session={{
          ...base.session!,
          mode: 'specialize',
          basePresetName: '毒舌主编',
        }}
      />,
    );

    expect(html).toContain('data-testid="genesis-slot-identity"');
    expect(html).toContain('data-testid="genesis-slot-skills"');
    expect(html).not.toContain('data-testid="genesis-slot-rehearsal"');
  });

  it('renders all 4 error recovery testids across upgrade_required, in_progress, and generic error states', () => {
    useI18nStore.setState({ locale: 'en' });
    const base = buildBaseProps();

    const upgradeHtml = renderToStaticMarkup(
      <GenesisTheaterStage
        {...base}
        session={{ ...base.session!, status: 'error', errorCode: 'node_upgrade_required' }}
      />,
    );
    expect(upgradeHtml).toContain('data-testid="genesis-error-card"');
    expect(upgradeHtml).toContain('data-error-category="upgrade_required"');
    expect(upgradeHtml).toContain('data-testid="genesis-upgrade-btn"');
    expect(upgradeHtml).toContain('musedesk-node upgrade');
    expect(upgradeHtml).not.toContain('data-testid="genesis-bg-btn"');

    const inProgressHtml = renderToStaticMarkup(
      <GenesisTheaterStage
        {...base}
        session={{ ...base.session!, status: 'running', errorCode: 'genesis_in_progress' }}
      />,
    );
    expect(inProgressHtml).toContain('data-error-category="in_progress"');
    expect(inProgressHtml).toContain('data-testid="genesis-resume-btn"');

    const genericHtml = renderToStaticMarkup(
      <GenesisTheaterStage
        {...base}
        session={{ ...base.session!, status: 'error', errorCode: 'unknown_err', message: 'Engine error' }}
      />,
    );
    expect(genericHtml).toContain('data-error-category="generic"');
    expect(genericHtml).toContain('data-testid="genesis-retry-btn"');
    expect(genericHtml).toContain('data-testid="genesis-switch-engine-btn"');
  });

  it('confirms all 5 zero-reference legacy landing dead files have been permanently removed', () => {
    const srcDir = path.resolve(__dirname, '../..');
    for (const relPath of [
      'components/landing/CoreFlowScene.tsx',
      'components/ArchitectureFlow.tsx',
      'components/landing/UserPathsSection.tsx',
      'components/PainPointShowcase.tsx',
      'components/VisualFeatureTour.tsx',
    ]) {
      expect(fs.existsSync(path.join(srcDir, relPath))).toBe(false);
    }
  });
});
