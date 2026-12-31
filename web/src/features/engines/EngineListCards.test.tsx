import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { PublicCustomEngineConfig } from '@/types/musedesk';
import { ApiEngineCard, PluginCliEngineCard } from './EngineListCards';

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
});
