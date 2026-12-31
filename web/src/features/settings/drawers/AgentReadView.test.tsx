import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { Agent, Host, Thread } from '@/types/musedesk';
import { AgentReadSections, type AgentReadSectionsProps } from './AgentReadView';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

const HOST: Host = {
  id: 'h1',
  name: 'Dev Mac',
  kind: 'mac',
  os: 'macOS 15',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  engines: { Claude: { logged: true, installed: true, account: 'a@b.c' } },
  usage: {},
};

const DEV_AGENT: Agent = {
  id: 'h1:a_dev',
  rawId: 'a_dev',
  hostId: HOST.id,
  name: '前端工程师',
  role: '前端开发',
  engine: 'Claude',
  status: 'idle',
  grad: 0,
  workspace: '/repo/musedesk',
};

const EXISTING_ADMIN: Agent = {
  ...DEV_AGENT,
  id: 'h1:a_sec',
  rawId: 'a_sec',
  name: '老秘书',
  isPlatformAdmin: true,
};

const GROUP: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: HOST.id,
  type: 'group',
  name: '项目研发群',
  agentId: '',
  members: [DEV_AGENT.id, EXISTING_ADMIN.id],
  lead: EXISTING_ADMIN.id,
  workspace: '/repo/musedesk',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

function renderRead(overrides: Partial<AgentReadSectionsProps> = {}): string {
  const props: AgentReadSectionsProps = {
    host: HOST,
    dmAgent: DEV_AGENT,
    agents: [DEV_AGENT, EXISTING_ADMIN],
    threads: [GROUP],
    skills: [],
    uiMode: 'geek',
    isSimple: false,
    editingProfile: false,
    currentPerm: 'ask',
    activeTrustedThreads: [],
    canDirectSendExample: true,
    exampleDisabledReason: null,
    onClose: NOOP,
    onEnterProfileEdit: NOOP,
    onSetPlatformAdmin: NOOP,
    onRequestConfirmPlatformAdmin: NOOP,
    onShareEmployee: NOOP,
    onGotoThread: NOOP,
    onRequestClear: NOOP,
    onRequestDelete: NOOP,
    canClearThread: true,
    canDeleteAgent: true,
    ...overrides,
  };
  return renderToStaticMarkup(<AgentReadSections {...props} />);
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8J: AgentReadView & AgentReadConfigAndAdmin pure-Node regression', () => {
  it('renders geek config card with 3 permission badges, platform-admin transfer hint, groups, and danger actions', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const askHtml = renderRead({ currentPerm: 'ask' });
    expect(askHtml).toContain('data-testid="drawer-share-employee-btn"');
    expect(askHtml).toContain('Agent 配置');
    expect(askHtml).toContain('手动审批');
    expect(askHtml).toContain('/repo/musedesk');
    expect(askHtml).toContain('data-testid="platform-admin-section"');
    expect(askHtml).toContain('data-testid="platform-admin-switch"');
    expect(askHtml).toContain('aria-checked="false"');
    expect(askHtml).toContain('当前平台秘书为「老秘书」，开启将自动移交权限。');
    expect(askHtml).toContain('项目研发群');
    expect(askHtml).toContain('清空对话记录');
    expect(askHtml).toContain('删除此 Agent');

    expect(renderRead({ currentPerm: 'readonly' })).toContain('只读');
    expect(renderRead({ currentPerm: 'auto' })).toContain('自动执行');
  });

  it('renders simple mode admin enabled state, hides config/danger when disallowed, and shows empty groups hint', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderRead({
      dmAgent: EXISTING_ADMIN,
      threads: [],
      uiMode: 'simple',
      isSimple: true,
      canClearThread: false,
      canDeleteAgent: false,
    });

    expect(html).not.toContain('Agent 配置');
    expect(html).toContain('平台总管权限');
    expect(html).toContain('aria-checked="true"');
    expect(html).not.toContain('自动移交权限');
    expect(html).toContain('还没有加入群聊');
    expect(html).not.toContain('清空对话记录');
    expect(html).not.toContain('移除此员工');
  });
});
