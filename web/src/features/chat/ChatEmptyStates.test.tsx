import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { ArchiveStats, Host } from '@/types/musedesk';
import * as emptyStatesMod from './ChatEmptyStates';
import { EmptyDmWelcomeView } from './EmptyDmWelcomeView';
import { OfflineHostState } from './OfflineHostState';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};
const NOOP_BOOL = () => false;
const NOOP_ASYNC = async () => false;

const EIGHT_ENGINE_HOST: Host = {
  id: 'h1',
  name: 'Studio Mac',
  kind: 'mac',
  os: 'macOS 15',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  engines: {
    Claude: { logged: true, installed: true, account: 'a@b.c' },
  },
  engineCatalog: [
    { engine: 'claude', installed: true, loggedIn: true, kind: 'builtin_cli' },
    { engine: 'codex', installed: true, loggedIn: false, kind: 'builtin_cli' },
    { engine: 'antigravity', installed: false, loggedIn: false, kind: 'builtin_cli' },
    { engine: 'api-ds', installed: true, loggedIn: true, kind: 'api_openai', displayName: 'DeepSeek', enabled: true },
    { engine: 'api-kimi', installed: true, loggedIn: false, kind: 'api_openai', displayName: 'Kimi', enabled: false },
    { engine: 'api-qwen', installed: true, loggedIn: true, kind: 'api_openai', displayName: 'Qwen', enabled: true },
    { engine: 'api-glm', installed: true, loggedIn: true, kind: 'api_openai', displayName: 'GLM', enabled: true },
    { engine: 'api-mini', installed: true, loggedIn: true, kind: 'api_openai', displayName: 'MiniMax', enabled: true },
  ],
  usage: {},
};

const EMPTY_ARCHIVE: ArchiveStats = { sessionCount: 0, docCount: 0, workspaceCount: 0, adoptedCount: 0, byEngine: {} };
const POPULATED_ARCHIVE: ArchiveStats = {
  sessionCount: 12,
  docCount: 4,
  workspaceCount: 3,
  adoptedCount: 1,
  byEngine: { claude: 7, codex: 3, antigravity: 2 },
};

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8H: ChatEmptyStates & OfflineHostState pure-Node regression', () => {
  it('preserves all 3 named exports from ChatEmptyStates.tsx', () => {
    expect(emptyStatesMod.EmptyDmWelcomeView).toBe(EmptyDmWelcomeView);
    expect(emptyStatesMod.OfflineHostState).toBe(OfflineHostState);
    expect(typeof emptyStatesMod.OnlineEmptyHostState).toBe('function');
  });

  it('renders OfflineHostState in simple mode and geek mode with copied state and +extra pills', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const simpleHtml = renderToStaticMarkup(
      <emptyStatesMod.OfflineHostState
        activeHost={{ ...EIGHT_ENGINE_HOST, status: 'offline' }}
        isSimple
        startCmd="musedesk-node start"
        copiedStart={false}
        onCopyStart={NOOP}
        onRecheck={NOOP}
        onSwitchToGeek={NOOP}
        onOpenHostModal={NOOP}
      />,
    );
    expect(simpleHtml).toContain('Studio Mac 当前离线');
    expect(simpleHtml).toContain('切换到极客模式查看配置指引');

    const geekHtml = renderToStaticMarkup(
      <emptyStatesMod.OfflineHostState
        activeHost={{ ...EIGHT_ENGINE_HOST, status: 'offline' }}
        isSimple={false}
        startCmd="musedesk-node start"
        copiedStart
        onCopyStart={NOOP}
        onRecheck={NOOP}
        onSwitchToGeek={NOOP}
        onOpenHostModal={NOOP}
      />,
    );
    expect(geekHtml).toContain('musedesk-node start');
    expect(geekHtml).toContain('已复制');
    expect(geekHtml).toContain('+2');
    expect(geekHtml).toContain('主机详情');
  });

  it('renders OnlineEmptyHostState with probing state, archiveStats card, and disabled button when disconnected', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const probingHtml = renderToStaticMarkup(
      <emptyStatesMod.OnlineEmptyHostState
        activeHost={EIGHT_ENGINE_HOST}
        hostAgents={[]}
        skills={[]}
        wsStatus="connected"
        probingEngines
        uiMode="geek"
        isSimple={false}
        activeWorkspace={null}
        activeGenesis={undefined}
        archiveStats={POPULATED_ARCHIVE}
        canOnlineUpgrade={false}
        onSwitchToGeek={NOOP}
        onOpenManualCreate={NOOP}
        onOpenEngines={NOOP}
        onOpenWizard={NOOP}
        onOpenSkills={NOOP}
        onOpenArchive={NOOP}
        onOpenDocs={NOOP}
        onTriggerNodeUpgrade={NOOP}
        onCreateCurated={NOOP_BOOL}
        onStartGenesis={NOOP_ASYNC}
        onConfirmGenesis={NOOP_BOOL}
        onCancelGenesis={NOOP}
        onMinimizeGenesis={NOOP}
        onResumeGenesisView={NOOP}
      />,
    );
    expect(probingHtml).toContain('检测中…');
    expect(probingHtml).toContain('检测终端中…');
    expect(probingHtml).toContain('12 条会话 · 4 份文档');
    expect(probingHtml).toContain('disabled=""');
    expect(probingHtml).toContain('+2');

    const disconnectedHtml = renderToStaticMarkup(
      <emptyStatesMod.OnlineEmptyHostState
        activeHost={EIGHT_ENGINE_HOST}
        hostAgents={[]}
        skills={[]}
        wsStatus="reconnecting"
        probingEngines={false}
        uiMode="geek"
        isSimple={false}
        activeWorkspace={null}
        activeGenesis={undefined}
        archiveStats={EMPTY_ARCHIVE}
        canOnlineUpgrade={false}
        onSwitchToGeek={NOOP}
        onOpenManualCreate={NOOP}
        onOpenEngines={NOOP}
        onOpenWizard={NOOP}
        onOpenSkills={NOOP}
        onOpenArchive={NOOP}
        onOpenDocs={NOOP}
        onTriggerNodeUpgrade={NOOP}
        onCreateCurated={NOOP_BOOL}
        onStartGenesis={NOOP_ASYNC}
        onConfirmGenesis={NOOP_BOOL}
        onCancelGenesis={NOOP}
        onMinimizeGenesis={NOOP}
        onResumeGenesisView={NOOP}
      />,
    );
    expect(disconnectedHtml).toContain('连接主机中…');
    expect(disconnectedHtml).toContain('已停用');
    expect(disconnectedHtml).not.toContain('已为你汇总本机历史记录');
  });
});
