import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ChatHeaderBar } from '@/features/chat/ChatHeaderBar';
import { ChatComposer } from '@/features/composer/ChatComposer';
import { WorkspaceSidebar } from '@/features/sidebar/WorkspaceSidebar';
import { computeMobileViewportMetrics, KEYBOARD_OPEN_THRESHOLD_PX } from '@/lib/useMobileViewport';
import type { Host, Thread, User } from '@/types/musedesk';

const mockUser: User = {
  id: 'u1',
  email: 'owner@musedesk.cc',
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

const mockGroup: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: 'MuseDesk项目',
  agentId: '',
  members: ['h1:a1'],
  lead: 'h1:a1',
  workspace: '/code/app',
  workspaceId: 'ws_app',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

describe('useMobileViewport & mobile composer/drawer ergonomics (AC-1)', () => {
  it('computes mobile viewport contraction, keyboardOpen threshold, and fallback cleanly', () => {
    // Keyboard open when visualViewport shrinks by >= 120px
    const openMetrics = computeMobileViewportMetrics(844, 520, 0);
    expect(openMetrics).toEqual({ heightPx: 520, keyboardOpen: true, offsetTopPx: 0 });

    // Exact threshold boundary
    expect(computeMobileViewportMetrics(800, 800 - KEYBOARD_OPEN_THRESHOLD_PX).keyboardOpen).toBe(true);
    expect(computeMobileViewportMetrics(800, 800 - KEYBOARD_OPEN_THRESHOLD_PX + 1).keyboardOpen).toBe(false);

    // Fallback when visualViewport is unavailable (desktop or legacy WebView)
    expect(computeMobileViewportMetrics(900, undefined)).toEqual({ heightPx: 900, keyboardOpen: false, offsetTopPx: 0 });
    expect(computeMobileViewportMetrics(900, null)).toEqual({ heightPx: 900, keyboardOpen: false, offsetTopPx: 0 });

    // Invalid inputs never produce NaN or negative values
    expect(computeMobileViewportMetrics(Number.NaN, -100)).toEqual({ heightPx: 0, keyboardOpen: false, offsetTopPx: 0 });
  });

  it('renders mobile-safe composer (>=16px textarea, 40px buttons, keyboardOpen pb compression)', () => {
    const baseProps = {
      activeHost: mockHost,
      activeThread: { ...mockGroup, typing: ['h1:a1'] },
      isSimple: false,
      input: 'hello',
      setInput: () => {},
      dragActive: false,
      setDragActive: () => {},
      showScrollBottom: false,
      activeThreadUnreadCount: 0,
      scrollToBottom: () => {},
      textareaRef: createRef<HTMLTextAreaElement>(),
      fileInputRef: createRef<HTMLInputElement>(),
      composerEngineMenuRef: createRef<HTMLDivElement>(),
      composerEngineMenuOpen: false,
      setComposerEngineMenuOpen: () => {},
      mentionOpen: false,
      setMentionOpen: () => {},
      mentionQuery: '',
      setMentionQuery: () => {},
      mentionIndex: 0,
      setMentionIndex: () => {},
      mentionCandidates: [],
      insertMention: () => {},
      citeOpen: false,
      setCiteOpen: () => {},
      citeQuery: '',
      setCiteQuery: () => {},
      archiveSessions: [],
      citedSessions: [],
      setCitedSessions: () => {},
      pendingAttachments: [],
      setPendingAttachments: () => {},
      referencedFiles: [],
      setReferencedFiles: () => {},
      queuedItems: [],
      workflowPromptMode: undefined,
      agentById: () => undefined,
      onAddFiles: () => {},
      onSend: () => {},
      onInterrupt: () => {},
      onSteerNow: () => {},
      onClearQueue: () => {},
      onRemoveQueued: () => {},
      onClearWorkflowPromptMode: () => {},
      onSetAgentPermission: () => {},
      onSwitchAgentEngine: () => {},
      onOpenEnginesModal: () => {},
      onOpenLightbox: () => {},
    };

    const closedHtml = renderToStaticMarkup(<ChatComposer {...baseProps} keyboardOpen={false} />);
    expect(closedHtml).toContain('text-[16px]');
    expect(closedHtml).toContain('safe-pb');
    expect(closedHtml).toContain('data-testid="composer-send-btn"');
    expect(closedHtml).toContain('data-testid="composer-stop-btn"');
    expect(closedHtml).toContain('data-testid="composer-mention-btn"');
    expect(closedHtml).toContain('data-testid="composer-attach-btn"');
    expect(closedHtml.match(/min-h-\[40px\]/g)?.length).toBeGreaterThanOrEqual(4);

    const openHtml = renderToStaticMarkup(<ChatComposer {...baseProps} keyboardOpen />);
    expect(openHtml).toContain('data-keyboard-open="true"');
    expect(openHtml).toContain('pb-1.5');
    expect(openHtml).not.toContain('safe-pb');
  });

  it('renders mobile drawer safe areas and 40px header menu button', () => {
    const sidebarHtml = renderToStaticMarkup(
      <MemoryRouter>
        <WorkspaceSidebar
        sbOpen
        user={mockUser}
        hosts={[mockHost]}
        activeHost={mockHost}
        activeHostId={mockHost.id}
        activeThreadId={mockGroup.id}
        isSimple={false}
        uiMode="geek"
        simpleTab="chats"
        sidebarFilter="all"
        hostMenuOpen={false}
        plusOpen={false}
        search=""
        workspaces={[]}
        namedWorkspaces={[]}
        selectedWorkspaceId="all"
        archiveStats={{ sessionCount: 0, docCount: 0, workspaceCount: 0, adoptedCount: 0, byEngine: {} }}
        attentionSummary={{
          aggregateBadgeCount: 0,
          tier1Total: 0,
          tier1Items: [],
          unreadTotal: 0,
          replyNeededCount: 0,
          needsMeThreadCount: 0,
          byThreadId: {},
          byWorkspaceId: {},
        }}
        otherWorkspacesAttention={{ count: 0, urgent: false }}
        scopedNeedsMeStats={{ count: 0, hasTier1: false, unreadCount: 0, unreadThreadIds: [] }}
        hostBadgeLevel="none"
        aggregateBadgeToneClass=""
        simpleMixedChats={[]}
        hostGroups={[mockGroup]}
        filteredAgents={[]}
        sortedGeekGroups={[mockGroup]}
        sortedGeekAgents={[]}
        enabledSkillsCount={0}
        userInitial="O"
        agentById={() => undefined}
        dmOf={() => undefined}
        lastText={() => ''}
        dmPreviewText={() => ''}
        formatShortTime={() => ''}
        onCloseSidebar={() => {}}
        onToggleHostMenu={() => {}}
        onCloseHostMenu={() => {}}
        onTogglePlusMenu={() => {}}
        onClosePlusMenu={() => {}}
        onSelectHost={() => {}}
        onSelectThread={() => {}}
        onSelectWorkspace={() => {}}
        onSetSearch={() => {}}
        onSetSimpleTab={() => {}}
        onChangeFilter={() => {}}
        onChangeUIMode={() => {}}
        onMarkThreadRead={() => {}}
        onMarkThreadsRead={() => 0}
        onFlash={() => {}}
        onOpenWizard={() => {}}
        onOpenHostDetail={() => {}}
        onOpenHireFlow={() => {}}
        onOpenGroupModal={() => {}}
        onOpenArchiveModal={() => {}}
        onOpenSkillsModal={() => {}}
        onOpenMemorySync={() => {}}
        onOpenSchedules={() => {}}
        onOpenChannels={() => {}}
        onOpenAccountModal={() => {}}
        onOpenAgentProfile={() => {}}
        onOpenCommandPalette={() => {}}
      />
      </MemoryRouter>,
    );
    expect(sidebarHtml).toContain('safe-pt safe-pb');
    expect(sidebarHtml).toContain('w-[min(86vw,320px)]');

    const headerHtml = renderToStaticMarkup(
      <ChatHeaderBar
        user={mockUser}
        activeHost={mockHost}
        activeThread={mockGroup}
        agents={[]}
        threads={[mockGroup]}
        workspaces={[]}
        topbarWorkspace={null}
        activeMemory={undefined}
        activeHandoffLoading={false}
        activeGenesis={undefined}
        showGenesisFloatingPill={false}
        flashText={null}
        wsStatus="connected"
        probingEngines={false}
        uiMode="geek"
        isSimple={false}
        notifyLevel="important"
        attentionSummary={{
          aggregateBadgeCount: 0,
          tier1Total: 0,
          tier1Items: [],
          unreadTotal: 0,
          replyNeededCount: 0,
        }}
        hostBadgeLevel="none"
        aggregateBadgeToneClass=""
        visibleDocsCount={0}
        showGitDiffEntry={false}
        memPct={10}
        memBadgeClass=""
        mobileMoreOpen={false}
        setMobileMoreOpen={() => {}}
        agentById={() => undefined}
        onOpenSidebar={() => {}}
        onOpenSettingsDrawer={() => {}}
        onOpenSettingsOrHost={() => {}}
        onJumpToAttention={() => {}}
        onOpenWizard={() => {}}
        onOpenHostDetail={() => {}}
        onOpenEngines={() => {}}
        onRefreshQuota={() => {}}
        onSelectThread={() => {}}
        onFlashOfflineSimple={() => {}}
        onChangeUIMode={() => {}}
        onChangeNotifyLevel={() => {}}
        onMarkAllRead={() => {}}
        onOpenGenesis={() => {}}
        onUpdateWorkspace={() => {}}
        onCreateWorkspace={() => {}}
        onCopyWorkspaceStyle={() => {}}
        onOpenMemory={() => {}}
        onQuickHandoff={() => {}}
        onOpenFiles={() => {}}
        onOpenDocs={() => {}}
        onOpenDiff={() => {}}
      />,
    );
    expect(headerHtml).toContain('data-testid="mobile-sidebar-menu-btn"');
    expect(headerHtml).toContain('h-10 w-10');
  });
});
