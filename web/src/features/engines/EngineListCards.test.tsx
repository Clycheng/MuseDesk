import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { Host, PublicCustomEngineConfig } from '@/types/musedesk';
import { EngineCardModelsStrip } from './EngineCardModelsStrip';
import { ApiEngineCard, PluginCliEngineCard } from './EngineListCards';
import { EnginesListView } from './EnginesListView';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

const API_ENGINE: PublicCustomEngineConfig = {
  id: 'api-anthropic-1',
  displayName: 'Claude Proxy',
  kind: 'api_anthropic',
  provider: 'anthropic',
  model: 'claude-sonnet-4',
  contextWindow: 200000,
  enabled: true,
  enableTools: true,
  hasApiKey: true,
  apiKeyPreview: 'sk-****89ab',
};

const CLI_ENGINE: PublicCustomEngineConfig = {
  id: 'cli-kimi',
  displayName: 'Kimi CLI',
  kind: 'plugin_cli',
  provider: 'kimi',
  contextWindow: 128000,
  enabled: true,
  command: 'kimi',
  args: ['--print', '{{prompt}}'],
  promptMode: 'arg',
  installed: true,
  version: 'v1.2.0',
  envKeys: ['KIMI_API_KEY'],
};

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8I: EngineListCards pure-Node rendering & status parity', () => {
  it('renders ApiEngineCard for Anthropic/OpenAI, tools vs chat-only, boundCount, and test ok/error states', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const okHtml = renderToStaticMarkup(
      <ApiEngineCard
        eng={API_ENGINE}
        boundCount={2}
        hostOnline
        togglingId={null}
        testSt={{ status: 'ok', latencyMs: 145 }}
        onToggleEnabled={NOOP}
        onTestItem={NOOP}
        onOpenEdit={NOOP}
        onRequestDelete={NOOP}
      />,
    );
    expect(okHtml).toContain('data-testid="engine-card-api-anthropic-1"');
    expect(okHtml).toContain('Anthropic API');
    expect(okHtml).toContain('工作区工具');
    expect(okHtml).toContain('sk-****89ab');
    expect(okHtml).toContain('2 位 Agent 使用中');
    expect(okHtml).toContain('role="switch"');
    expect(okHtml).toContain('role="status"');
    expect(okHtml).toContain('145 ms');

    const chatOnlyErrHtml = renderToStaticMarkup(
      <ApiEngineCard
        eng={{ ...API_ENGINE, id: 'api-oa', kind: 'api_openai', enableTools: false, hasApiKey: false, envVarMissing: true }}
        boundCount={0}
        hostOnline
        togglingId={null}
        testSt={{ status: 'error', error: '401 Unauthorized' }}
        onToggleEnabled={NOOP}
        onTestItem={NOOP}
        onOpenEdit={NOOP}
        onRequestDelete={NOOP}
      />,
    );
    expect(chatOnlyErrHtml).toContain('OpenAI API');
    expect(chatOnlyErrHtml).toContain('仅对话');
    expect(chatOnlyErrHtml).toContain('无需密钥');
    expect(chatOnlyErrHtml).toContain('环境变量未设置');
    expect(chatOnlyErrHtml).toContain('role="alert"');
    expect(chatOnlyErrHtml).toContain('401 Unauthorized');
  });

  it('renders PluginCliEngineCard for ready probe, notFound, and envVarMissing states', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const okHtml = renderToStaticMarkup(
      <PluginCliEngineCard
        eng={CLI_ENGINE}
        boundCount={1}
        hostOnline
        togglingId={null}
        testSt={{ status: 'ok', version: 'kimi 1.2.0', latencyMs: 42, resolvedPath: '/usr/local/bin/kimi' }}
        onToggleEnabled={NOOP}
        onTestItem={NOOP}
        onOpenEdit={NOOP}
        onRequestDelete={NOOP}
      />,
    );
    expect(okHtml).toContain('data-testid="engine-card-cli-kimi"');
    expect(okHtml).toContain('本机 CLI');
    expect(okHtml).toContain('kimi --print {{prompt}}');
    expect(okHtml).toContain('探活成功 · kimi 1.2.0 · 耗时 42 ms');
    expect(okHtml).toContain('路径：/usr/local/bin/kimi');

    const notFoundHtml = renderToStaticMarkup(
      <PluginCliEngineCard
        eng={{ ...CLI_ENGINE, installed: false }}
        boundCount={0}
        hostOnline
        togglingId={null}
        testSt={{ status: 'error', error: 'ENOENT' }}
        onToggleEnabled={NOOP}
        onTestItem={NOOP}
        onOpenEdit={NOOP}
        onRequestDelete={NOOP}
      />,
    );
    expect(notFoundHtml).toContain('未找到命令');
    expect(notFoundHtml).toContain('探活失败：ENOENT');

    const envMissingHtml = renderToStaticMarkup(
      <PluginCliEngineCard
        eng={{ ...CLI_ENGINE, envVarMissing: true }}
        boundCount={0}
        hostOnline
        togglingId={null}
        onToggleEnabled={NOOP}
        onTestItem={NOOP}
        onOpenEdit={NOOP}
        onRequestDelete={NOOP}
      />,
    );
    expect(envMissingHtml).toContain('环境变量未设置');
    expect(envMissingHtml).toContain('缺少变量');
  });

  it('Wave 14A: renders concrete model chips on built-in/API/CC cards (no pure-number placeholder, expand >6, EN 0 CJK)', () => {
    const host: Host = {
      id: 'h1',
      name: 'Mac',
      kind: 'mac',
      os: 'macOS',
      arch: 'arm64',
      status: 'online',
      engines: {
        Claude: { logged: true, installed: true, account: 'ok', availableModels: ['claude-sonnet-4-5', 'claude-opus-4-1'] },
        Codex: { logged: true, installed: true, account: 'ok', availableModels: ['gpt-5.4', 'o3'] },
        Antigravity: {
          logged: true,
          installed: true,
          account: 'ok',
          model: 'gemini-3-pro',
          availableModels: ['gemini-3-pro', 'gemini-2.5-pro', 'gemini-2.5-flash'],
        },
      },
      usage: {},
    };

    useI18nStore.setState({ locale: 'zh-CN' });
    const zhHtml = renderToStaticMarkup(
      <EnginesListView
        host={host}
        hostOnline
        hostAgents={[]}
        loading={false}
        listError={null}
        customEngines={[API_ENGINE]}
        claudeCompatList={[]}
        apiEngineList={[API_ENGINE]}
        pluginCliList={[]}
        togglingId={null}
        itemTestState={{ 'api-anthropic-1': { status: 'ok', latencyMs: 88, models: ['claude-opus-4-1', 'claude-haiku-4-5'] } }}
        onOpenAddApi={NOOP}
        onOpenAddPluginCli={NOOP}
        onOpenEdit={NOOP}
        onToggleEnabled={NOOP}
        onQuickSwitchModel={NOOP}
        onTestItem={NOOP}
        onRequestDelete={NOOP}
        onRefreshStatus={NOOP}
      />,
    );
    expect(zhHtml).toContain('data-testid="engine-models-strip-claude"');
    expect(zhHtml).toContain('data-testid="engine-models-strip-codex"');
    expect(zhHtml).toContain('data-testid="engine-models-strip-antigravity"');
    expect(zhHtml).toContain('claude-sonnet-4-5');
    expect(zhHtml).toContain('gpt-5.4');
    expect(zhHtml).toContain('gemini-3-pro');
    expect(zhHtml).toContain('data-testid="engine-model-chip-api-anthropic-1-claude-sonnet-4"');
    expect(zhHtml).toContain('data-testid="engine-model-chip-api-anthropic-1-claude-opus-4-1"');
    expect(zhHtml).toContain('data-testid="engine-models-refresh-antigravity"');
    expect(zhHtml).not.toMatch(/· \d+ 模型/);

    // Expand toggle appears when >6 models; EN locale renders 0 CJK
    useI18nStore.setState({ locale: 'en' });
    const enStripHtml = renderToStaticMarkup(
      <EngineCardModelsStrip
        engineId="api-oa"
        models={['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8']}
        currentModel="m7"
        selectable
        hostOnline
        fetchRequest={{ id: 'api-oa', kind: 'api_openai' }}
        onSelectModel={NOOP}
      />,
    );
    expect(enStripHtml).toContain('Available Models');
    expect(enStripHtml).toContain('Refresh Models');
    expect(enStripHtml).toContain('Show all 8');
    expect(enStripHtml).toContain('data-testid="engine-model-chip-api-oa-m7"');
    expect(enStripHtml).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
