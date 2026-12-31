import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { EngineInfo, Host } from '@/types/musedesk';
import { resolveSelectedEngineDescription } from './CreateAgentEngineHelpers';
import { CreateAgentEngineSection } from './CreateAgentEngineSection';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};
const pickZh = (zh: string) => zh;

const OWNER_HOST: Host = {
  id: 'h_owner',
  name: 'Dev Mac',
  kind: 'mac',
  os: 'macOS 15',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  engines: {
    Claude: { logged: false, installed: true, account: '' },
    Codex: { logged: false, installed: false, account: '' },
    'cc-kimi': { logged: true, installed: true, account: '', kind: 'claude_compat', displayName: 'Kimi CC', model: 'kimi-k2', enabled: true },
    'api-ds': { logged: true, installed: true, account: '', kind: 'api_openai', displayName: 'DeepSeek', model: 'deepseek-chat', enabled: true },
    'cli-aider': { logged: true, installed: true, account: '', kind: 'plugin_cli', displayName: 'Aider', command: 'aider', enabled: true },
  },
  engineCatalog: [
    { engine: 'claude', installed: true, loggedIn: false, kind: 'builtin_cli' },
    { engine: 'cc-kimi', installed: true, loggedIn: true, kind: 'claude_compat', displayName: 'Kimi CC', model: 'kimi-k2', enabled: true },
    { engine: 'api-ds', installed: true, loggedIn: true, kind: 'api_openai', displayName: 'DeepSeek', model: 'deepseek-chat', enabled: true },
    { engine: 'cli-aider', installed: true, loggedIn: true, kind: 'plugin_cli', displayName: 'Aider', command: 'aider', enabled: true },
  ],
  usage: {},
};

const ISOLATED_EMPTY_HOST: Host = {
  ...OWNER_HOST,
  id: 'h_iso',
  accessRole: 'member',
  accessMode: 'isolated_tenant',
  tenantId: 'ten_1',
  engines: {},
  engineCatalog: [],
};

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8F: CreateAgentEngineHelpers decomposition & pure-Node regression', () => {
  it('renders simple mode alerts for offline, isolated, and unlogged states, and returns empty when ready', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const offlineHtml = renderToStaticMarkup(
      <CreateAgentEngineSection
        host={OWNER_HOST} isSimple engine="Claude" resolvedEngine="Claude" logged={false}
        isConnecting={false} hostOnline={false} probingEngines={false}
        onSelectEngine={NOOP} onSwitchToGeek={NOOP}
      />,
    );
    expect(offlineHtml).toContain('你的电脑当前未在线');
    expect(offlineHtml).toContain('切换到极客模式查看配置指引');

    const isolatedHtml = renderToStaticMarkup(
      <CreateAgentEngineSection
        host={ISOLATED_EMPTY_HOST} isSimple engine="Claude" resolvedEngine="Claude" logged={false}
        isConnecting={false} hostOnline probingEngines={false}
        onSelectEngine={NOOP} onSwitchToGeek={NOOP}
      />,
    );
    expect(isolatedHtml).toContain('当前独立隔离区尚未分配可用的代理 API 引擎');
    expect(isolatedHtml).not.toContain('切换到极客模式查看配置指引');

    const readyHtml = renderToStaticMarkup(
      <CreateAgentEngineSection
        host={OWNER_HOST} isSimple engine="Claude" resolvedEngine="Claude" logged
        isConnecting={false} hostOnline probingEngines={false} onSelectEngine={NOOP}
      />,
    );
    expect(readyHtml).toBe('');
  });

  it('renders owner engine groups and Claude CLI login guide with mirror toggle when unlogged', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <CreateAgentEngineSection
        host={OWNER_HOST} isSimple={false} engine="Claude" resolvedEngine="Claude" logged={false}
        isConnecting={false} hostOnline probingEngines={false}
        onSelectEngine={NOOP} onOpenEngines={NOOP} onRefreshEngines={NOOP}
      />,
    );

    expect(html).toContain('data-testid="create-agent-claude-compat-group"');
    expect(html).toContain('data-testid="create-agent-plugin-cli-group"');
    expect(html).toContain('Kimi CC');
    expect(html).toContain('DeepSeek');
    expect(html).toContain('Aider');
    expect(html).toContain('国内镜像加速');
    expect(html).toContain('官方源');
    expect(html).toContain('claude login');
    expect(html).toContain('我已登录，立即重新检测状态');
  });

  it('covers all 5 branches of resolveSelectedEngineDescription', () => {
    const ccInfo: EngineInfo = { engine: 'cc-kimi', installed: true, loggedIn: true, kind: 'claude_compat', model: 'kimi-k2' };
    const cliInfo: EngineInfo = { engine: 'cli-aider', installed: true, loggedIn: true, kind: 'plugin_cli', command: 'aider' };
    const apiNoTools: EngineInfo = { engine: 'api-chat', installed: true, loggedIn: true, kind: 'api_openai', model: 'gpt-4o', capabilities: { supportsTools: false } };
    const apiWithTools: EngineInfo = { engine: 'api-ds', installed: true, loggedIn: true, kind: 'api_openai', model: 'deepseek-chat', capabilities: { supportsTools: true } };

    expect(resolveSelectedEngineDescription({ hostName: 'Mac', selectedIsBuiltin: true, selectedDisplayName: 'Claude Code', selectedEngineInfo: undefined, pick: pickZh })).toContain('使用本机已登录的 Claude Code');
    expect(resolveSelectedEngineDescription({ hostName: 'Mac', selectedIsBuiltin: false, selectedDisplayName: 'Kimi CC', selectedEngineInfo: ccInfo, pick: pickZh })).toContain('直连原生 Claude Code（kimi-k2）');
    expect(resolveSelectedEngineDescription({ hostName: 'Mac', selectedIsBuiltin: false, selectedDisplayName: 'Aider', selectedEngineInfo: cliInfo, pick: pickZh })).toContain('调用本机命令行「aider」');
    expect(resolveSelectedEngineDescription({ hostName: 'Mac', selectedIsBuiltin: false, selectedDisplayName: 'Chat', selectedEngineInfo: apiNoTools, pick: pickZh })).toContain('当前已关闭工作区工具');
    expect(resolveSelectedEngineDescription({ hostName: 'Mac', selectedIsBuiltin: false, selectedDisplayName: 'DeepSeek', selectedEngineInfo: apiWithTools, pick: pickZh })).toContain('支持工作区文件读写');
  });

  it('renders isolated tenant engine section with empty-API notice when host exposes no proxy APIs', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <CreateAgentEngineSection
        host={ISOLATED_EMPTY_HOST} isSimple={false} engine="Claude" resolvedEngine="Claude" logged={false}
        isConnecting={false} hostOnline probingEngines={false} onSelectEngine={NOOP}
      />,
    );

    expect(html).toContain('data-testid="create-agent-isolated-engine-section"');
    expect(html).toContain('data-testid="tenant-no-api-engine-notice"');
    expect(html).not.toContain('data-testid="create-agent-claude-compat-group"');
  });
});
