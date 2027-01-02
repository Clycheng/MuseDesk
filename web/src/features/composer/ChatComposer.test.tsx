import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MENTION_ALL_TOKEN } from '@/features/chat/mentionComposer';
import { ChatComposer, type ChatComposerProps } from '@/features/composer/ChatComposer';
import { renderHistoryStatusBar } from '@/features/composer/ChatComposerChrome';
import {
  type ComposerKeyEvent,
  computeComposerMentionState,
  createComposerKeyDownHandler,
  extractPastedFiles,
  resolveComposerPlaceholder,
} from '@/features/composer/chatComposerHelpers';
import type { Agent, Host, Thread } from '@/types/musedesk';

const MOCK_HOST: Host = {
  id: 'h1',
  name: 'Mac Mini',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {},
  usage: {},
};

function makeAgent(id: string, name: string): Agent {
  return {
    id,
    rawId: id,
    hostId: 'h1',
    name,
    role: 'Engineer',
    engine: 'codex',
    grad: 0,
    status: 'idle',
    workspace: '/tmp',
  };
}

const FOUR_AGENTS = [
  makeAgent('h1:a1', '负责人'),
  makeAgent('h1:a2', '前端工程师'),
  makeAgent('h1:a3', '后端工程师'),
  makeAgent('h1:a4', '测试'),
];

const MOCK_GROUP: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: '项目群',
  agentId: '',
  members: FOUR_AGENTS.map((a) => a.id),
  lead: 'h1:a1',
  workspace: '/tmp',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

const MOCK_DM: Thread = {
  ...MOCK_GROUP,
  id: 'h1:dm1',
  rawId: 'dm1',
  type: 'dm',
  name: '前端工程师',
  agentId: 'h1:a2',
  members: ['h1:a2'],
};

function makeBaseProps(overrides: Partial<ChatComposerProps> = {}): ChatComposerProps {
  return {
    activeHost: MOCK_HOST,
    activeThread: MOCK_GROUP,
    isSimple: false,
    input: '',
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
    mentionCandidates: FOUR_AGENTS,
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
    agentById: (id) => FOUR_AGENTS.find((a) => a.id === id),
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
    ...overrides,
  };
}

function makeKeyEvent(opts: {
  key: string;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}): { event: ComposerKeyEvent; prevented: () => boolean } {
  let isPrevented = false;
  const event: ComposerKeyEvent = {
    key: opts.key,
    shiftKey: Boolean(opts.shiftKey),
    preventDefault: () => {
      isPrevented = true;
    },
    nativeEvent: {
      isComposing: Boolean(opts.isComposing),
      keyCode: opts.keyCode ?? 0,
    },
  };
  return { event, prevented: () => isPrevented };
}

describe('ChatComposer & chatComposerHelpers (pure Node)', () => {
  it('renders chat-composer-shell, keyboardOpen state, jump-to-bottom-btn unread variants, and mention-all-hint', () => {
    const html = renderToStaticMarkup(
      createElement(
        ChatComposer,
        makeBaseProps({
          keyboardOpen: true,
          showScrollBottom: true,
          activeThreadUnreadCount: 3,
          input: '@全体成员 请核对发版清单',
        }),
      ),
    );
    expect(html).toContain('data-testid="chat-composer-shell"');
    expect(html).toContain('data-keyboard-open="true"');
    expect(html).toContain('data-testid="jump-to-bottom-btn"');
    expect(html).toMatch(/3 条新消息|3 new messages/);
    expect(html).toContain('data-testid="mention-all-hint"');
    expect(html).toMatch(/将依次唤醒 4 位成员|Will notify 4 members sequentially/);

    const latestHtml = renderToStaticMarkup(
      createElement(
        ChatComposer,
        makeBaseProps({
          keyboardOpen: false,
          showScrollBottom: true,
          activeThreadUnreadCount: 0,
          activeThread: MOCK_DM,
        }),
      ),
    );
    expect(latestHtml).toContain('data-keyboard-open="false"');
    expect(latestHtml).toContain('data-testid="jump-to-bottom-btn"');
    expect(latestHtml).toMatch(/最新消息|Latest/);
    expect(latestHtml).not.toContain('data-testid="mention-all-hint"');
  });

  it('resolves all workflowPromptMode and thread placeholders accurately', () => {
    const pick = (zh: string) => zh;
    const t = (key: string, vars?: Record<string, string>) =>
      vars?.name ? `${key}:${vars.name}` : key;

    expect(
      resolveComposerPlaceholder({ workflowPromptMode: 'revise', isGroup: true, isSimple: false, t, pick }),
    ).toContain('修改意见');
    expect(
      resolveComposerPlaceholder({ workflowPromptMode: 'supplement', isGroup: false, isSimple: true, t, pick }),
    ).toContain('补充缺失信息');
    expect(
      resolveComposerPlaceholder({ workflowPromptMode: undefined, isGroup: true, isSimple: false, t, pick }),
    ).toBe('wb.placeholderGroup');
    expect(
      resolveComposerPlaceholder({
        workflowPromptMode: undefined,
        isGroup: false,
        isSimple: false,
        dmAgentName: '前端工程师',
        t,
        pick,
      }),
    ).toBe('wb.placeholderDm:前端工程师');
    expect(
      resolveComposerPlaceholder({ workflowPromptMode: undefined, isGroup: false, isSimple: true, t, pick }),
    ).toBe('wb.placeholderDm:成员');

    const reviseHtml = renderToStaticMarkup(
      createElement(ChatComposer, makeBaseProps({ workflowPromptMode: 'revise' })),
    );
    expect(reviseHtml).toMatch(/修改意见|Describe the requested revisions/);

    const supplementHtml = renderToStaticMarkup(
      createElement(ChatComposer, makeBaseProps({ workflowPromptMode: 'supplement' })),
    );
    expect(supplementHtml).toMatch(/补充缺失信息|Add missing context/);
  });

  it('computes mention state and handles @mention ArrowDown/ArrowUp/Enter/Tab/Escape plus IME guards', () => {
    expect(
      computeComposerMentionState({
        isGroup: true,
        groupMemberNames: FOUR_AGENTS.map((a) => a.name),
        mentionQuery: '全体',
        mentionCandidatesCount: 4,
        input: '@全体成员 hi',
      }),
    ).toEqual({
      groupMemberCount: 4,
      showMentionAll: true,
      totalMentionItems: 5,
      showBroadcastAllHint: true,
    });

    let currentIndex = 0;
    const setMentionIndex = vi.fn((updater: number | ((prev: number) => number)) => {
      currentIndex = typeof updater === 'function' ? updater(currentIndex) : updater;
    });
    const setMentionOpen = vi.fn();
    const insertMention = vi.fn();
    const onSend = vi.fn();

    const makeHandler = (overrides: Partial<Parameters<typeof createComposerKeyDownHandler>[0]> = {}) =>
      createComposerKeyDownHandler({
        mentionOpen: true,
        totalMentionItems: 3,
        mentionIndex: currentIndex,
        showMentionAll: true,
        mentionCandidates: FOUR_AGENTS.slice(0, 2),
        setMentionIndex,
        setMentionOpen,
        insertMention,
        onSend,
        ...overrides,
      });

    // ArrowDown and ArrowUp wrap around cleanly
    const down = makeKeyEvent({ key: 'ArrowDown' });
    makeHandler()(down.event);
    expect(down.prevented()).toBe(true);
    expect(currentIndex).toBe(1);

    const up = makeKeyEvent({ key: 'ArrowUp' });
    makeHandler()(up.event);
    expect(up.prevented()).toBe(true);
    expect(currentIndex).toBe(0);

    const upWrap = makeKeyEvent({ key: 'ArrowUp' });
    makeHandler()(upWrap.event);
    expect(currentIndex).toBe(2);

    // Enter with index 0 selects @全体成员; Tab with index 1 selects first candidate
    const enterAll = makeKeyEvent({ key: 'Enter', keyCode: 13 });
    makeHandler({ mentionIndex: 0 })(enterAll.event);
    expect(enterAll.prevented()).toBe(true);
    expect(insertMention).toHaveBeenCalledWith(MENTION_ALL_TOKEN);

    const tabMember = makeKeyEvent({ key: 'Tab', keyCode: 9 });
    makeHandler({ mentionIndex: 1 })(tabMember.event);
    expect(tabMember.prevented()).toBe(true);
    expect(insertMention).toHaveBeenCalledWith('负责人');

    // Escape closes mention popup
    const esc = makeKeyEvent({ key: 'Escape' });
    makeHandler()(esc.event);
    expect(esc.prevented()).toBe(true);
    expect(setMentionOpen).toHaveBeenCalledWith(false);

    // IME composing / keyCode 229 / Process suppresses both mention confirm and onSend
    insertMention.mockClear();
    for (const imeEvt of [
      makeKeyEvent({ key: 'Enter', isComposing: true }),
      makeKeyEvent({ key: 'Enter', keyCode: 229 }),
      makeKeyEvent({ key: 'Process', keyCode: 0 }),
      makeKeyEvent({ key: 'Tab', keyCode: 229 }),
    ]) {
      makeHandler({ mentionIndex: 0 })(imeEvt.event);
      makeHandler({ mentionOpen: false })(imeEvt.event);
      expect(imeEvt.prevented()).toBe(false);
    }
    expect(insertMention).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();

    // Shift+Enter does not send; plain Enter sends
    const shiftEnter = makeKeyEvent({ key: 'Enter', shiftKey: true, keyCode: 13 });
    makeHandler({ mentionOpen: false })(shiftEnter.event);
    expect(shiftEnter.prevented()).toBe(false);
    expect(onSend).not.toHaveBeenCalled();

    const sendEnter = makeKeyEvent({ key: 'Enter', keyCode: 13 });
    makeHandler({ mentionOpen: false })(sendEnter.event);
    expect(sendEnter.prevented()).toBe(true);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('extracts only file items from clipboard data', () => {
    const fileA = { name: 'a.png' } as File;
    const fileB = { name: 'b.txt' } as File;
    const extracted = extractPastedFiles({
      items: [
        { kind: 'string', getAsFile: () => null },
        { kind: 'file', getAsFile: () => fileA },
        { kind: 'file', getAsFile: () => null },
        { kind: 'file', getAsFile: () => fileB },
      ],
    });
    expect(extracted).toEqual([fileA, fileB]);
    expect(extractPastedFiles(null)).toEqual([]);
    expect(extractPastedFiles({ items: null })).toEqual([]);
  });

  it('prioritizes @mention over history navigation, blocks IME on history hook, and renders history status bar in ZH/EN with EN 0 CJK', () => {
    const onHistoryKeyDown = vi.fn(() => true);
    const onSend = vi.fn();
    const setMentionIndex = vi.fn();
    const setMentionOpen = vi.fn();

    const withMention = createComposerKeyDownHandler({
      mentionOpen: true, totalMentionItems: 2, mentionIndex: 0, showMentionAll: false,
      mentionCandidates: FOUR_AGENTS.slice(0, 2), setMentionIndex, setMentionOpen,
      insertMention: vi.fn(), onHistoryKeyDown, onSend,
    });
    const upMention = makeKeyEvent({ key: 'ArrowUp' });
    withMention(upMention.event);
    expect(upMention.prevented()).toBe(true);
    expect(onHistoryKeyDown).not.toHaveBeenCalled();

    // IME composing blocks onHistoryKeyDown
    const withoutMention = createComposerKeyDownHandler({
      mentionOpen: false, totalMentionItems: 0, mentionIndex: 0, showMentionAll: false,
      mentionCandidates: [], setMentionIndex, setMentionOpen,
      insertMention: vi.fn(), onHistoryKeyDown, onSend,
    });
    const imeUp = makeKeyEvent({ key: 'ArrowUp', isComposing: true });
    withoutMention(imeUp.event);
    expect(onHistoryKeyDown).not.toHaveBeenCalled();

    // Non-IME ArrowUp delegates to onHistoryKeyDown and short-circuits before Enter send
    const plainUp = makeKeyEvent({ key: 'ArrowUp' });
    withoutMention(plainUp.event);
    expect(onHistoryKeyDown).toHaveBeenCalledTimes(1);

    const zhHtml = renderToStaticMarkup(renderHistoryStatusBar({ index: 1, total: 5, onRestore: vi.fn(), pick: (zh) => zh }));
    expect(zhHtml).toContain('data-testid="composer-history-bar"');
    expect(zhHtml).toContain('历史指令 2/5');
    expect(zhHtml).toContain('↑↓ 切换 · Esc 还原');
    expect(zhHtml).toContain('还原输入');
    expect(zhHtml).toContain('aria-label="退出历史并还原输入"');

    const enHtml = renderToStaticMarkup(renderHistoryStatusBar({ index: 1, total: 5, onRestore: vi.fn(), pick: (_zh, en) => en }));
    expect(enHtml).toContain('History 2/5');
    expect(enHtml).toContain('↑↓ Browse · Esc Restore');
    expect(enHtml).toContain('Restore input');
    expect(enHtml).toContain('aria-label="Exit history and restore input"');
    expect(enHtml).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
