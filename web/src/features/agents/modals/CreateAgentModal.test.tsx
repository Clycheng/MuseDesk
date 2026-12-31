import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { Host } from '@/types/musedesk';
import { CreateAgentModal, type CreateAgentModalProps } from './CreateAgentModal';

vi.mock('@/components/ModalShell', () => ({
  ModalShell: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div data-testid="modal-shell">{children}</div> : null,
}));

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

const ONLINE_HOST: Host = {
  id: 'h1',
  name: 'Mac mini',
  kind: 'mac',
  os: 'macOS',
  arch: 'arm64',
  status: 'online',
  engines: {
    Claude: { logged: true, installed: true, account: 'dev@musedesk.cc' },
    Codex: { logged: false, installed: false, account: '' },
    Antigravity: { logged: false, installed: false, account: '' },
  },
  usage: {},
};

const ISOLATED_TENANT_HOST: Host = {
  ...ONLINE_HOST,
  id: 'h_iso',
  accessRole: 'member',
  accessMode: 'isolated_tenant',
  tenantId: 'ten_1',
  engines: {
    Claude: { logged: false, installed: false, account: '' },
    'api-kimi': { logged: true, installed: true, account: 'proxy' },
  },
  engineCatalog: [
    {
      engine: 'api-kimi',
      displayName: 'Kimi K2',
      kind: 'api_openai',
      provider: 'moonshot',
      model: 'kimi-k2',
      enabled: true,
      installed: true,
      loggedIn: true,
      source: 'host_proxy',
    },
  ],
};

function buildProps(overrides: Partial<CreateAgentModalProps> = {}): CreateAgentModalProps {
  return {
    open: true,
    onClose: NOOP,
    host: ONLINE_HOST,
    existingCount: 0,
    workspaces: [{ id: 'w1', name: 'Work Repo', rootPath: '~/work/repo', sessionCount: 1, docCount: 0, lastActiveAt: 0 }],
    skills: [],
    wsStatus: 'connected',
    probingEngines: false,
    creating: false,
    uiMode: 'geek',
    onOpenTalentStudio: NOOP,
    onCreate: NOOP,
    ...overrides,
  };
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8B: CreateAgentModal decomposition (geek/simple, offline, isolated_tenant)', () => {
  it('renders geek mode with Talent Studio link, local path input, and enabled submit button', () => {
    useI18nStore.setState({ locale: 'en' });
    const html = renderToStaticMarkup(<CreateAgentModal {...buildProps()} />);

    expect(html).toContain('Create Agent');
    expect(html).toContain('data-testid="open-talent-studio-from-geek"');
    expect(html).toContain('Leave blank for general folder');
    expect(html).toContain('data-testid="create-agent-submit-btn"');
    expect(html).toContain('>Create</button>');
    expect(html).not.toContain('data-testid="create-agent-submit-btn" disabled=""');
  });

  it('renders simple mode without geek-only Talent Studio banner or raw local path input', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(<CreateAgentModal {...buildProps({ uiMode: 'simple' })} />);

    expect(html).toContain('雇佣 AI 员工');
    expect(html).not.toContain('data-testid="open-talent-studio-from-geek"');
    expect(html).not.toContain('~/.musedesk/general');
    expect(html).toContain('立即上岗');
  });

  it('disables submit and shows offline label when host or websocket is offline', () => {
    useI18nStore.setState({ locale: 'en' });
    const html = renderToStaticMarkup(
      <CreateAgentModal {...buildProps({ host: { ...ONLINE_HOST, status: 'offline' }, wsStatus: 'disconnected' })} />,
    );

    expect(html).toContain('data-testid="create-agent-submit-btn" disabled=""');
    expect(html).toContain('Host offline');
  });

  it('hides local filesystem path input for isolated_tenant members while allowing workspace pill selection', () => {
    useI18nStore.setState({ locale: 'en' });
    const html = renderToStaticMarkup(<CreateAgentModal {...buildProps({ host: ISOLATED_TENANT_HOST })} />);

    expect(html).toContain('Workspace (optional)');
    expect(html).toContain('Work Repo');
    expect(html).not.toContain('~/.musedesk/general');
    expect(html).not.toContain('data-testid="create-agent-submit-btn" disabled=""');
  });
});
