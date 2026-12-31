import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { Agent, Host, Thread } from '@/types/musedesk';
import { SettingsDrawer, type SettingsDrawerProps } from './SettingsDrawer';

vi.mock('@/components/DrawerShell', () => ({
  DrawerShell: ({ open, title, footer, children }: { open: boolean; title: string; footer?: ReactNode; children: ReactNode }) =>
    open ? (
      <div data-testid="drawer-shell" data-title={title}>
        {children}
        {footer && <div data-testid="drawer-footer">{footer}</div>}
      </div>
    ) : null,
}));

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

const HOST: Host = {
  id: 'h1',
  name: 'Mac mini',
  kind: 'mac',
  os: 'macOS',
  arch: 'arm64',
  status: 'online',
  engines: { Claude: { logged: true, account: 'a@b.c' } },
  usage: {},
};

const AGENT: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: 'Alex',
  role: 'Staff Engineer',
  engine: 'Claude',
  grad: 1,
  workspace: '~/work/app',
  permissionMode: 'auto',
  status: 'idle',
};

const DM_THREAD: Thread = {
  id: 'h1:dm-a1',
  rawId: 'dm-a1',
  hostId: 'h1',
  type: 'dm',
  name: 'Alex',
  agentId: 'h1:a1',
  members: [],
  lead: '',
  workspace: '~/work/app',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

const GROUP_THREAD: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: 'Release Squad',
  agentId: '',
  members: ['h1:a1'],
  lead: 'h1:a1',
  workspace: '~/work/app',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

function buildProps(overrides: Partial<SettingsDrawerProps> = {}): SettingsDrawerProps {
  return {
    open: true,
    onClose: NOOP,
    host: HOST,
    thread: DM_THREAD,
    agents: [AGENT],
    threads: [DM_THREAD, GROUP_THREAD],
    workspaces: [{ id: 'w1', name: 'Work', rootPath: '~/work/app', sessionCount: 1, docCount: 0, lastActiveAt: 0 }],
    skills: [],
    onSwitchEngine: NOOP,
    onGotoThread: NOOP,
    onUpdateGroup: NOOP,
    ...overrides,
  };
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8A: SettingsDrawer decomposition (DM read/edit, Group, empty state)', () => {
  it('returns empty markup when thread or host is null', () => {
    expect(renderToStaticMarkup(<SettingsDrawer {...buildProps({ thread: null })} />)).toBe('');
    expect(renderToStaticMarkup(<SettingsDrawer {...buildProps({ host: null })} />)).toBe('');
  });

  it('renders DM read view in geek and simple modes with localized drawer titles', () => {
    useI18nStore.setState({ locale: 'en' });
    const geekHtml = renderToStaticMarkup(<SettingsDrawer {...buildProps({ uiMode: 'geek' })} />);
    expect(geekHtml).toContain('data-title="Agent Details"');
    expect(geekHtml).toContain('Alex');
    expect(geekHtml).not.toContain('data-testid="drawer-footer"');

    useI18nStore.setState({ locale: 'zh-CN' });
    const simpleHtml = renderToStaticMarkup(<SettingsDrawer {...buildProps({ uiMode: 'simple' })} />);
    expect(simpleHtml).toContain('data-title="员工简历"');
    expect(simpleHtml).toContain('Alex');
  });

  it('renders DM edit form and Save/Cancel footer when initialEditProfile is true', () => {
    useI18nStore.setState({ locale: 'en' });
    const editHtml = renderToStaticMarkup(<SettingsDrawer {...buildProps({ initialEditProfile: true })} />);
    expect(editHtml).toContain('data-testid="drawer-footer"');
    expect(editHtml).toContain('Save Changes');
    expect(editHtml).toContain('Cancel');
  });

  it('renders GroupDetailsPanel for group threads', () => {
    useI18nStore.setState({ locale: 'en' });
    const groupHtml = renderToStaticMarkup(<SettingsDrawer {...buildProps({ thread: GROUP_THREAD })} />);
    expect(groupHtml).toContain('data-title="Group Details"');
    expect(groupHtml).toContain('Release Squad');
  });
});
