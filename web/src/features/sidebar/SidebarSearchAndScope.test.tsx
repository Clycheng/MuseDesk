import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostAttentionSummary } from '@musedesk/core';
import {
  ALL_WORKSPACES_DOT_COLOR,
  buildWorkspaceSwitcherOptions,
  GENERAL_WORKSPACE_DOT_COLOR,
  SidebarArchiveButton,
  SidebarSearchAndScope,
  type SidebarSearchAndScopeProps,
} from '@/features/sidebar/SidebarSearchAndScope';
import { GENERAL_WORKSPACE_ID } from '@/features/sidebar/workspaceScope';
import { useI18nStore } from '@/lib/i18n';
import type { Host, User, WorkspaceInfo } from '@/types/musedesk';

const mockUser: User = {
  id: 'u1',
  email: 'owner@example.com',
  displayName: 'Owner',
};

const mockHost: Host = {
  id: 'h1',
  name: 'Mac Mini',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {},
  usage: {},
};

const workspaces: WorkspaceInfo[] = [
  {
    id: 'ws_musedesk',
    name: 'MuseDesk',
    rootPath: '/code/musedesk',
    accentColor: '#16A34A',
    sessionCount: 12,
    docCount: 4,
    lastActiveAt: 1700000000,
  },
  {
    id: 'ws_unitpulse',
    name: 'UnitPulse',
    rootPath: '/code/unitpulse',
    accentColor: '#D97706',
    sessionCount: 5,
    docCount: 2,
    lastActiveAt: 1700000100,
  },
];

const attentionSummary: HostAttentionSummary = {
  aggregateBadgeCount: 5,
  tier1Total: 2,
  tier1Items: [],
  unreadTotal: 5,
  replyNeededCount: 1,
  needsMeThreadCount: 2,
  byThreadId: {},
  byWorkspaceId: {
    [GENERAL_WORKSPACE_ID]: {
      workspaceId: GENERAL_WORKSPACE_ID,
      unreadCount: 1,
      tier1Count: 0,
      replyNeededCount: 0,
      attentionThreadCount: 1,
      hasUrgent: false,
    },
    ws_musedesk: {
      workspaceId: 'ws_musedesk',
      unreadCount: 0,
      tier1Count: 0,
      replyNeededCount: 0,
      attentionThreadCount: 0,
      hasUrgent: false,
    },
    ws_unitpulse: {
      workspaceId: 'ws_unitpulse',
      unreadCount: 4,
      tier1Count: 2,
      replyNeededCount: 1,
      attentionThreadCount: 2,
      hasUrgent: true,
    },
  },
};

function makeProps(overrides: Partial<SidebarSearchAndScopeProps> = {}): SidebarSearchAndScopeProps {
  return {
    user: mockUser,
    activeHost: mockHost,
    isSimple: false,
    search: '',
    workspaces,
    namedWorkspaces: workspaces,
    selectedWorkspaceId: 'ws_musedesk',
    archiveStats: { sessionCount: 42, docCount: 18, workspaceCount: 2, adoptedCount: 5, byEngine: {} },
    attentionSummary,
    otherWorkspacesAttention: { count: 4, urgent: true },
    onSetSearch: () => {},
    onSelectWorkspace: () => {},
    onOpenArchiveModal: () => {},
    onCloseSidebar: () => {},
    onOpenCommandPalette: () => {},
    ...overrides,
  };
}

describe('SidebarSearchAndScope (US-03L4 Track A)', () => {
  const initialLocale = useI18nStore.getState().locale;

  afterEach(() => {
    useI18nStore.setState({ locale: initialLocale });
  });

  it('removes the permanent blue history summary banner and renders a subtle low-frequency archive icon button', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const zhHtml = renderToStaticMarkup(<SidebarSearchAndScope {...makeProps()} />);

    // Permanent blue "历史汇总 · X 会话 / Y 文档 · 接管" bar must be gone
    expect(zhHtml).not.toContain('历史汇总 · 42 会话');
    expect(zhHtml).not.toContain('History · 42 sessions');
    expect(zhHtml).not.toContain('bg-[var(--accent-soft)]');
    expect(zhHtml).not.toMatch(/>接管</);
    expect(zhHtml).not.toMatch(/>Adopt</);

    // Subtle low-frequency archive trigger button is present with count tooltip
    expect(zhHtml).toContain('data-testid="sidebar-archive-trigger"');
    expect(zhHtml).toContain('data-session-count="42"');
    expect(zhHtml).toContain('data-doc-count="18"');
    expect(zhHtml).toMatch(/aria-label="(本机历史会话汇总与接管|Local session history &amp; adopt)"/);
    expect(zhHtml).toMatch(/title="(本机历史会话汇总与接管（42 会话 \/ 18 文档）|Local session history &amp; adopt \(42 sessions \/ 18 docs\))"/);

    // Verify English locale too
    useI18nStore.setState({ locale: 'en' });
    const enHtml = renderToStaticMarkup(<SidebarSearchAndScope {...makeProps()} />);
    expect(enHtml).not.toContain('History · 42 sessions');
    expect(enHtml).not.toMatch(/>Adopt</);
    expect(enHtml).toContain('data-testid="sidebar-archive-trigger"');
    expect(enHtml).toContain('title="Local session history &amp; adopt (42 sessions / 18 docs)"');
  });

  it('triggers onOpenArchiveModal and onCloseSidebar when clicking the archive button', () => {
    const onOpenArchiveModal = vi.fn();
    const onCloseSidebar = vi.fn();
    const el = SidebarArchiveButton({
      archiveStats: { sessionCount: 10, docCount: 3, workspaceCount: 1, adoptedCount: 1, byEngine: {} },
      title: '本机历史会话汇总与接管（10 会话 / 3 文档）',
      ariaLabel: '本机历史会话汇总与接管',
      onOpenArchiveModal,
      onCloseSidebar,
    });

    el.props.onClick();
    expect(onOpenArchiveModal).toHaveBeenCalledTimes(1);
    expect(onCloseSidebar).toHaveBeenCalledTimes(1);
  });

  it('renders a first-class workspace switcher showing active workspace color dot, name, and cross-workspace pending attention badge', () => {
    useI18nStore.setState({ locale: 'zh-CN' });

    // 1. Real project workspace selected with cross-workspace urgent pending badge
    const wsHtml = renderToStaticMarkup(<SidebarSearchAndScope {...makeProps({ selectedWorkspaceId: 'ws_musedesk' })} />);
    expect(wsHtml).toContain('data-testid="workspace-switcher-bar"');
    expect(wsHtml).toContain('data-testid="workspace-switcher"');
    expect(wsHtml).toContain('data-active-workspace="ws_musedesk"');
    expect(wsHtml).toContain('data-active-color="#16A34A"');
    expect(wsHtml).toContain('background-color:#16A34A');
    expect(wsHtml).toContain('MuseDesk');
    expect(wsHtml).toContain('data-testid="workspace-switcher-badge"');
    expect(wsHtml).toContain('data-urgent="true"');
    expect(wsHtml).toContain('>4<');

    // 2. General space selected with no other-workspace attention
    const generalHtml = renderToStaticMarkup(
      <SidebarSearchAndScope
        {...makeProps({
          selectedWorkspaceId: GENERAL_WORKSPACE_ID,
          otherWorkspacesAttention: { count: 0, urgent: false },
        })}
      />,
    );
    expect(generalHtml).toContain(`data-active-workspace="${GENERAL_WORKSPACE_ID}"`);
    expect(generalHtml).toContain(`data-active-color="${GENERAL_WORKSPACE_DOT_COLOR}"`);
    expect(generalHtml).toMatch(/通用空间|General Space/);
    expect(generalHtml).not.toContain('data-testid="workspace-switcher-badge"');

    // 3. All projects selected
    const allHtml = renderToStaticMarkup(<SidebarSearchAndScope {...makeProps({ selectedWorkspaceId: 'all' })} />);
    expect(allHtml).toContain('data-active-workspace="all"');
    expect(allHtml).toContain(`data-active-color="${ALL_WORKSPACES_DOT_COLOR}"`);
    expect(allHtml).toMatch(/全部项目|All Projects/);
  });

  it('builds complete workspace switcher options with color dots, paths, session badges, and attention counts', () => {
    const opts = buildWorkspaceSwitcherOptions({
      isSimple: false,
      scopedWorkspaces: workspaces,
      attentionSummary,
      allProjectsLabel: '全部项目',
      pick: (zh) => zh,
    });

    expect(opts.map((o) => o.value)).toEqual(['all', GENERAL_WORKSPACE_ID, 'ws_musedesk', 'ws_unitpulse']);
    expect(opts[0]).toMatchObject({ value: 'all', label: '全部项目', colorDot: ALL_WORKSPACES_DOT_COLOR, badge: 2 });
    expect(opts[1]).toMatchObject({
      value: GENERAL_WORKSPACE_ID,
      label: '通用空间',
      colorDot: GENERAL_WORKSPACE_DOT_COLOR,
      attentionCount: 1,
      attentionUrgent: false,
    });
    expect(opts[2]).toMatchObject({
      value: 'ws_musedesk',
      label: 'MuseDesk',
      colorDot: '#16A34A',
      description: '/code/musedesk',
      badge: 12,
      attentionCount: 0,
    });
    expect(opts[3]).toMatchObject({
      value: 'ws_unitpulse',
      label: 'UnitPulse',
      colorDot: '#D97706',
      attentionCount: 4,
      attentionUrgent: true,
    });
  });
});
