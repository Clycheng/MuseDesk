import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EnginesModal } from '@/components/EnginesModal';
import { ApiEngineFormSection } from '@/features/engines/ApiEngineFormSection';
import { EngineFormFooter, EngineFormStatusBanners } from '@/features/engines/EngineFormFooter';
import {
  buildEngineUpsertPayload,
  buildItemTestPayload,
  buildPluginEnvPayload,
  buildToggleEnginePayload,
  computeEngineDeleteMeta,
  createApiDraft,
  createEditDraft,
  createPluginCliDraft,
  detectCommandWithFlags,
  ENV_KEY_RE,
  formatArgsPreview,
  validateEngineForm,
} from '@/features/engines/engineFormHelpers';
import { EnginesListView } from '@/features/engines/EnginesListView';
import { PluginCliAdvancedSection } from '@/features/engines/PluginCliAdvancedSection';
import { PluginCliFormSection } from '@/features/engines/PluginCliFormSection';
import { API_ENGINE_PRESETS, PLUGIN_CLI_PRESETS } from '@/lib/constants';
import type { Agent, Host, PublicCustomEngineConfig } from '@/types/musedesk';

const pickZh = (zh: string, _en: string) => zh;

const SAMPLE_HOST: Host = {
  id: 'h1',
  name: 'Dev Mac',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {
    Claude: { installed: true, logged: true, account: 'owner' },
    Codex: { installed: true, logged: false, account: '' },
  },
  usage: {},
};

const SAMPLE_API_ENGINE: PublicCustomEngineConfig = {
  id: 'deepseek',
  displayName: 'DeepSeek',
  kind: 'api_openai',
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  hasApiKey: true,
  apiKeyPreview: 'sk-****89ab',
  contextWindow: 128000,
  accentColor: '#2563eb',
  enabled: true,
  enableTools: true,
};

const SAMPLE_CLI_ENGINE: PublicCustomEngineConfig = {
  id: 'kimi_cli',
  displayName: 'Kimi CLI',
  kind: 'plugin_cli',
  provider: 'kimi_cli',
  command: 'kimi',
  args: ['--print', '{{prompt}}'],
  promptMode: 'arg',
  outputMode: 'plain_stream',
  versionArgs: ['--version'],
  timeoutSec: 300,
  envKeys: ['KIMI_API_KEY', 'HTTP_PROXY'],
  contextWindow: 128000,
  accentColor: '#0f766e',
  enabled: true,
  installed: true,
  version: '1.2.0',
};

describe('US-03L4 engineFormHelpers pure logic & 0600 secret invariants (AC-1, AC-2)', () => {
  it('detects flags embedded in command input and formats CLI argument previews cleanly', () => {
    expect(detectCommandWithFlags('kimi')).toBeNull();
    expect(detectCommandWithFlags('/usr/local/bin/kimi')).toBeNull();
    expect(detectCommandWithFlags('C:\\Program Files\\My Tool\\cli.exe')).toBeNull();
    expect(detectCommandWithFlags('kimi --print -m fast')).toEqual({
      bin: 'kimi',
      extraArgs: ['--print', '-m', 'fast'],
    });

    expect(formatArgsPreview('kimi', ['--print'])).toBe('$ kimi --print');
    const longPreview = formatArgsPreview('/usr/local/bin/super-long-cli', ['--model', 'claude-sonnet-4-5-20250929', '--print']);
    expect(longPreview.length).toBe(48);
    expect(longPreview.endsWith('…')).toBe(true);
  });

  it('enforces ENV_KEY_RE, 0600 env removal/clear semantics, and API/CLI form validation rules', () => {
    expect(ENV_KEY_RE.test('GEMINI_API_KEY')).toBe(true);
    expect(ENV_KEY_RE.test('_PRIVATE_1')).toBe(true);
    expect(ENV_KEY_RE.test('1BAD_KEY')).toBe(false);
    expect(ENV_KEY_RE.test('BAD-KEY')).toBe(false);
    expect(ENV_KEY_RE.test('KEY WITH SPACE')).toBe(false);

    const envPayload = buildPluginEnvPayload(
      [
        { uid: '1', key: ' GEMINI_API_KEY ', value: 'secret-val', showValue: false },
        { uid: '2', key: 'EMPTY_VAL', value: '', showValue: false },
        { uid: '3', key: '', value: 'ignored', showValue: false },
      ],
      ['OLD_KEY'],
      false,
    );
    expect(envPayload).toEqual({
      env: { GEMINI_API_KEY: 'secret-val' },
      removeEnvKeys: ['OLD_KEY'],
      clearEnv: false,
    });

    // Offline host blocked
    const apiDraft = createApiDraft(API_ENGINE_PRESETS[0], [], false);
    expect(
      validateEngineForm({ draft: apiDraft, editingEngine: null, existingIds: [], hostOnline: false, pick: pickZh })?.message,
    ).toContain('离线');

    // Remote API requires key unless editing with saved key and !clearApiKey
    expect(
      validateEngineForm({ draft: apiDraft, editingEngine: null, existingIds: [], hostOnline: true, pick: pickZh })?.message,
    ).toContain('API Key');
    expect(
      validateEngineForm({ draft: apiDraft, editingEngine: SAMPLE_API_ENGINE, existingIds: ['deepseek'], hostOnline: true, pick: pickZh }),
    ).toBeNull();
    expect(
      validateEngineForm({
        draft: { ...apiDraft, clearApiKey: true },
        editingEngine: SAMPLE_API_ENGINE,
        existingIds: ['deepseek'],
        hostOnline: true,
        pick: pickZh,
      })?.message,
    ).toContain('API Key');

    // Local endpoint allows empty key
    expect(
      validateEngineForm({
        draft: { ...apiDraft, baseUrl: 'http://localhost:11434/v1', apiKey: '' },
        editingEngine: null,
        existingIds: [],
        hostOnline: true,
        pick: pickZh,
      }),
    ).toBeNull();

    // Plugin CLI: rejects control chars, invalid timeout, invalid ENV_KEY_RE, and empty new env value
    const cliDraft = createPluginCliDraft(PLUGIN_CLI_PRESETS[0], [], false);
    expect(
      validateEngineForm({
        draft: { ...cliDraft, cliCommand: 'kimi\nrm -rf' },
        editingEngine: null,
        existingIds: [],
        hostOnline: true,
        pick: pickZh,
      })?.message,
    ).toContain('控制字符');
    expect(
      validateEngineForm({
        draft: { ...cliDraft, cliTimeoutSec: '5' },
        editingEngine: null,
        existingIds: [],
        hostOnline: true,
        pick: pickZh,
      })?.inAdvanced,
    ).toBe(true);
    expect(
      validateEngineForm({
        draft: { ...cliDraft, envRows: [{ uid: '1', key: '9INVALID', value: 'v', showValue: false }] },
        editingEngine: null,
        existingIds: [],
        hostOnline: true,
        pick: pickZh,
      })?.inAdvanced,
    ).toBe(true);
    // Existing saved env key with blank value is allowed unless marked removed/cleared
    expect(
      validateEngineForm({
        draft: { ...createEditDraft(SAMPLE_CLI_ENGINE), envRows: [{ uid: '1', key: 'KIMI_API_KEY', value: '', showValue: false }] },
        editingEngine: SAMPLE_CLI_ENGINE,
        existingIds: ['kimi_cli'],
        hostOnline: true,
        pick: pickZh,
      }),
    ).toBeNull();
    expect(
      validateEngineForm({
        draft: {
          ...createEditDraft(SAMPLE_CLI_ENGINE),
          removeEnvKeys: ['KIMI_API_KEY'],
          envRows: [{ uid: '1', key: 'KIMI_API_KEY', value: '', showValue: false }],
        },
        editingEngine: SAMPLE_CLI_ENGINE,
        existingIds: ['kimi_cli'],
        hostOnline: true,
        pick: pickZh,
      })?.inAdvanced,
    ).toBe(true);
  });

  it('builds exact upsert/test/toggle payloads and computes delete fallback metadata', () => {
    const cliDraft = {
      ...createEditDraft(SAMPLE_CLI_ENGINE),
      envRows: [{ uid: '1', key: 'KIMI_API_KEY', value: '$KIMI_KEY', showValue: false }],
      removeEnvKeys: ['HTTP_PROXY'],
      clearEnv: false,
    };
    const upsert = buildEngineUpsertPayload(cliDraft, SAMPLE_CLI_ENGINE, false);
    expect(upsert.id).toBe('kimi_cli');
    expect(upsert.kind).toBe('plugin_cli');
    expect(upsert.env).toEqual({ KIMI_API_KEY: '$KIMI_KEY' });
    expect(upsert.removeEnvKeys).toEqual(['HTTP_PROXY']);
    expect(upsert.clearEnv).toBe(false);
    expect(upsert.enabled).toBe(true);

    const toggled = buildToggleEnginePayload(SAMPLE_API_ENGINE);
    expect(toggled.enabled).toBe(false);
    expect(toggled.apiKey).toBe('');

    const probe = buildItemTestPayload(SAMPLE_CLI_ENGINE);
    expect(probe.kind).toBe('plugin_cli');
    expect(probe.command).toBe('kimi');

    const agents: Agent[] = Array.from({ length: 6 }, (_, i) => ({
      id: `h1:a${i}`,
      rawId: `a${i}`,
      hostId: 'h1',
      name: `员工${i + 1}`,
      role: '研发',
      engine: 'deepseek',
      workspace: '/ws',
      grad: 0,
      status: 'idle',
    }));
    const meta = computeEngineDeleteMeta(SAMPLE_API_ENGINE, agents, SAMPLE_HOST, false);
    expect(meta?.affected).toHaveLength(6);
    expect(meta?.fallbackName).toBe('Claude');
    expect(meta?.listedNames).toContain('等 6 位');
  });
});

describe('US-03L4 EnginesModal decomposed views SSR rendering (AC-2)', () => {
  it('renders EnginesListView, API/Plugin CLI form sections, footer, and EnginesModal cleanly with zero regressions', () => {
    const noop = () => {};
    const listHtml = renderToStaticMarkup(
      <EnginesListView
        host={SAMPLE_HOST}
        hostOnline
        hostAgents={[]}
        loading={false}
        listError={null}
        customEngines={[SAMPLE_API_ENGINE, SAMPLE_CLI_ENGINE]}
        claudeCompatList={[]}
        apiEngineList={[SAMPLE_API_ENGINE]}
        pluginCliList={[SAMPLE_CLI_ENGINE]}
        togglingId={null}
        itemTestState={{}}
        onOpenAddApi={noop}
        onOpenAddPluginCli={noop}
        onOpenEdit={noop}
        onToggleEnabled={noop}
        onTestItem={noop}
        onRequestDelete={noop}
        onRefreshStatus={noop}
      />,
    );
    expect(listHtml).toContain('0600');
    expect(listHtml).toContain('data-testid="engines-api-section"');
    expect(listHtml).toContain('data-testid="engine-card-deepseek"');
    expect(listHtml).toContain('sk-****89ab');
    expect(listHtml).toContain('data-testid="engines-plugin-cli-section"');
    expect(listHtml).toContain('data-testid="engine-card-kimi_cli"');
    expect(listHtml).toContain('$ kimi --print {{prompt}}');

    const apiHtml = renderToStaticMarkup(
      <ApiEngineFormSection
        draft={createEditDraft(SAMPLE_API_ENGINE)}
        editingEngine={SAMPLE_API_ENGINE}
        slugTrimmed="deepseek"
        slugValid
        slugConflict={false}
        advancedOpen
        advancedSectionRef={createRef<HTMLDivElement>()}
        onUpdateDraft={noop}
        onApplyPreset={noop}
        onToggleAdvanced={noop}
      />,
    );
    expect(apiHtml).toContain('data-testid="engine-display-name-input"');
    expect(apiHtml).toContain('data-testid="engine-enable-tools-switch"');
    expect(apiHtml).toContain('sk-****89ab');

    const cliHtml = renderToStaticMarkup(
      <>
        <PluginCliFormSection
          draft={createEditDraft(SAMPLE_CLI_ENGINE)}
          editingEngine={SAMPLE_CLI_ENGINE}
          focusedArgIdxRef={{ current: null }}
          onUpdateDraft={noop}
          onApplyPreset={noop}
        />
        <PluginCliAdvancedSection
          draft={createEditDraft(SAMPLE_CLI_ENGINE)}
          editingEngine={SAMPLE_CLI_ENGINE}
          slugValid
          slugConflict={false}
          advancedOpen
          advancedSectionRef={createRef<HTMLDivElement>()}
          onUpdateDraft={noop}
          onToggleAdvanced={noop}
        />
        <EngineFormStatusBanners category="plugin_cli" formError={null} formTestState={{ status: 'ok', version: '1.2.0', latencyMs: 12 }} />
        <EngineFormFooter category="plugin_cli" editing hostOnline saving={false} testStatus="idle" onTest={noop} onCancel={noop} onSave={noop} />
      </>,
    );
    expect(cliHtml).toContain('data-testid="plugin-cli-command-input"');
    expect(cliHtml).toContain('data-testid="plugin-cli-saved-env-KIMI_API_KEY"');
    expect(cliHtml).toContain('data-testid="engine-form-test-result"');
    expect(cliHtml).toContain('data-testid="engine-form-save-btn"');

    // EnginesModal preserves public signature and safely returns empty in SSR without document
    const modalHtml = renderToStaticMarkup(
      <EnginesModal open onClose={noop} host={SAMPLE_HOST} agents={[]} />,
    );
    expect(modalHtml).toBe('');
  });
});
