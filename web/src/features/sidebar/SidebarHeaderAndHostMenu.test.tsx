import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { Host, User } from '@/types/musedesk';
import { SidebarHeaderAndHostMenu, type SidebarHeaderAndHostMenuProps } from './SidebarHeaderAndHostMenu';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

const USER: User = { id: 'u1', email: 'owner@musedesk.cc', displayName: 'Owner' };
const OWNER_HOST: Host = {
  id: 'h_owner', name: 'Owner Mac', kind: 'mac', os: 'macOS 15', arch: 'arm64',
  status: 'online', accessRole: 'owner', engines: {}, usage: {},
};
const ISOLATED_HOST: Host = {
  ...OWNER_HOST, id: 'h_iso', name: 'Team Mac', accessRole: 'member', accessMode: 'isolated_tenant', tenantId: 'ten_1',
};
const SHARED_HOST: Host = {
  ...OWNER_HOST, id: 'h_shared', name: 'Shared Mac', accessRole: 'member', accessMode: 'shared_scope',
};

function renderHeader(overrides: Partial<SidebarHeaderAndHostMenuProps> = {}): string {
  const props: SidebarHeaderAndHostMenuProps = {
    user: USER,
    hosts: [OWNER_HOST],
    activeHost: OWNER_HOST,
    activeHostId: OWNER_HOST.id,
    isSimple: false,
    hostMenuOpen: true,
    plusOpen: true,
    onToggleHostMenu: NOOP,
    onCloseHostMenu: NOOP,
    onTogglePlusMenu: NOOP,
    onClosePlusMenu: NOOP,
    onSelectHost: NOOP,
    onOpenWizard: NOOP,
    onOpenHostDetail: NOOP,
    onOpenHireFlow: NOOP,
    onOpenGroupModal: NOOP,
    onOpenArchiveModal: NOOP,
    onFlash: NOOP,
    ...overrides,
  };
  return renderToStaticMarkup(
    <MemoryRouter>
      <SidebarHeaderAndHostMenu {...props} />
    </MemoryRouter>,
  );
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8C: SidebarHeaderAndHostMenu decomposition & role permission gates', () => {
  it('renders full owner host menu and plus actions including host detail and archive takeover', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderHeader();

    expect(html).toContain('Owner Mac');
    expect(html).toContain('接入新主机');
    expect(html).toContain('主机详情');
    expect(html).toContain('aria-label="创建"');
    expect(html).toContain('创建 Agent');
    expect(html).toContain('接管历史会话');
    expect(html).not.toContain('data-testid="isolated-tenant-host-badge"');
    expect(html).not.toContain('data-testid="shared-host-badge"');
  });

  it('shows isolated-tenant badge and keeps agent/group creation while hiding owner-only host & archive actions', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderHeader({ hosts: [ISOLATED_HOST], activeHost: ISOLATED_HOST, activeHostId: ISOLATED_HOST.id });

    expect(html).toContain('data-testid="isolated-tenant-host-badge"');
    expect(html).toContain('aria-label="创建"');
    expect(html).toContain('创建 Agent');
    expect(html).toContain('发起群聊');
    expect(html).not.toContain('接入新主机');
    expect(html).not.toContain('主机详情');
    expect(html).not.toContain('接管历史会话');
  });

  it('shows shared-host badge and hides the entire + creation menu for shared_scope members', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderHeader({ hosts: [SHARED_HOST], activeHost: SHARED_HOST, activeHostId: SHARED_HOST.id });

    expect(html).toContain('data-testid="shared-host-badge"');
    expect(html).not.toContain('aria-label="创建"');
    expect(html).not.toContain('接入新主机');
    expect(html).not.toContain('主机详情');
    expect(html).not.toContain('接管历史会话');
  });
});
