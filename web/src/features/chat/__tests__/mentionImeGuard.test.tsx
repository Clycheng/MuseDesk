// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IME_POST_COMPOSITION_GUARD_MS,
  isImeComposingKeyEvent,
  shouldSuppressImeConfirmKey,
} from '@/features/chat/MentionMirrorTextarea';
import { ChatComposer, type ChatComposerProps } from '@/features/composer/ChatComposer';
import type { Agent, Host, Thread } from '@/types/musedesk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MOCK_HOST: Host = {
  id: 'h1',
  name: 'Mac',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {},
  usage: {},
};

const AGENT_1: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: '前端开发',
  role: 'Engineer',
  engine: 'codex',
  grad: 0,
  status: 'idle',
  workspace: '/tmp',
};

const MOCK_GROUP: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: '项目群',
  agentId: '',
  members: [AGENT_1.id],
  lead: AGENT_1.id,
  workspace: '/tmp',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

function makeComposerProps(overrides: Partial<ChatComposerProps> = {}): ChatComposerProps {
  return {
    activeHost: MOCK_HOST,
    activeThread: MOCK_GROUP,
    isSimple: false,
    input: "a's'da'd",
    setInput: vi.fn(),
    dragActive: false,
    setDragActive: vi.fn(),
    showScrollBottom: false,
    activeThreadUnreadCount: 0,
    scrollToBottom: vi.fn(),
    textareaRef: createRef<HTMLTextAreaElement>(),
    fileInputRef: createRef<HTMLInputElement>(),
    composerEngineMenuRef: createRef<HTMLDivElement>(),
    composerEngineMenuOpen: false,
    setComposerEngineMenuOpen: vi.fn(),
    mentionOpen: false,
    setMentionOpen: vi.fn(),
    mentionQuery: '',
    setMentionQuery: vi.fn(),
    mentionIndex: 0,
    setMentionIndex: vi.fn(),
    mentionCandidates: [AGENT_1],
    insertMention: vi.fn(),
    citeOpen: false,
    setCiteOpen: vi.fn(),
    citeQuery: '',
    setCiteQuery: vi.fn(),
    archiveSessions: [],
    citedSessions: [],
    setCitedSessions: vi.fn(),
    pendingAttachments: [],
    setPendingAttachments: vi.fn(),
    referencedFiles: [],
    setReferencedFiles: vi.fn(),
    queuedItems: [],
    workflowPromptMode: undefined,
    agentById: (id) => (id === AGENT_1.id ? AGENT_1 : undefined),
    onAddFiles: vi.fn(),
    onSend: vi.fn(),
    onInterrupt: vi.fn(),
    onSteerNow: vi.fn(),
    onClearQueue: vi.fn(),
    onRemoveQueued: vi.fn(),
    onClearWorkflowPromptMode: vi.fn(),
    onSetAgentPermission: vi.fn(),
    onSwitchAgentEngine: vi.fn(),
    onOpenEnginesModal: vi.fn(),
    onOpenLightbox: vi.fn(),
    ...overrides,
  };
}

function dispatchKeyDown(target: HTMLElement, init: KeyboardEventInit & { keyCode?: number }) {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  if (init.keyCode !== undefined) {
    Object.defineProperty(ev, 'keyCode', { value: init.keyCode });
  }
  target.dispatchEvent(ev);
  return ev;
}

describe('IME confirm key guard (macOS WeChat / Sogou / Safari Enter fix)', () => {
  it('pure helpers enforce all 4 IME suppression rules and exact 120ms boundary', () => {
    expect(isImeComposingKeyEvent({ key: 'Enter', isComposing: true })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Enter', keyCode: 229 })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Process', keyCode: 0 })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false })).toBe(false);

    // 1. composingRef
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Enter',
        keyCode: 13,
        isComposing: false,
        composingRef: true,
        lastCompositionEndAt: 0,
        now: 1000,
      }),
    ).toBe(true);

    // 2 & 3. isComposing / keyCode=229 / key='Process'
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Enter',
        keyCode: 229,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 0,
        now: 1000,
      }),
    ).toBe(true);
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Process',
        keyCode: 0,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 0,
        now: 1000,
      }),
    ).toBe(true);

    // 4. post-compositionend < 120ms for Enter / Tab
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Enter',
        keyCode: 13,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1000 + IME_POST_COMPOSITION_GUARD_MS - 1,
      }),
    ).toBe(true);
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Tab',
        keyCode: 9,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1050,
      }),
    ).toBe(true);

    // >= 120ms allows normal Enter & Tab
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Enter',
        keyCode: 13,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1000 + IME_POST_COMPOSITION_GUARD_MS,
      }),
    ).toBe(false);

    // Non-Enter/Tab keys are not suppressed after compositionend
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Backspace',
        keyCode: 8,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1010,
      }),
    ).toBe(false);
  });

  describe('ChatComposer + MentionMirrorTextarea DOM interaction', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-31T01:00:00.000Z'));
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
      vi.useRealTimers();
    });

    it('blocks Enter during composition, keyCode=229, key=Process, and <120ms after compositionend, then sends at >=120ms', () => {
      const onSend = vi.fn();
      act(() => {
        root.render(<ChatComposer {...makeComposerProps({ onSend })} />);
      });
      const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
      expect(textarea).not.toBeNull();

      // 1. Active composition (compositionstart without compositionend)
      act(() => {
        textarea.dispatchEvent(new Event('compositionstart', { bubbles: true }));
        dispatchKeyDown(textarea, { key: 'Enter', keyCode: 13, isComposing: false });
      });
      expect(onSend).not.toHaveBeenCalled();

      // 2. macOS WeChat / Sogou / Safari pattern: compositionend fires BEFORE keydown(Enter)
      act(() => {
        textarea.dispatchEvent(new Event('compositionend', { bubbles: true }));
      });
      vi.advanceTimersByTime(30);
      act(() => {
        dispatchKeyDown(textarea, { key: 'Enter', keyCode: 13, isComposing: false });
      });
      expect(onSend).not.toHaveBeenCalled();

      // 3. keyCode === 229 and key === 'Process' even after window expires
      vi.advanceTimersByTime(200);
      act(() => {
        dispatchKeyDown(textarea, { key: 'Enter', keyCode: 229, isComposing: false });
        dispatchKeyDown(textarea, { key: 'Process', keyCode: 0, isComposing: false });
        dispatchKeyDown(textarea, { key: 'Enter', keyCode: 13, isComposing: true });
      });
      expect(onSend).not.toHaveBeenCalled();

      // 4. Normal Enter (>= 120ms after compositionend, non-IME) sends message
      act(() => {
        dispatchKeyDown(textarea, { key: 'Enter', keyCode: 13, isComposing: false });
      });
      expect(onSend).toHaveBeenCalledTimes(1);
    });

    it('blocks @mention popup Enter/Tab confirmation during post-compositionend window and confirms once >=120ms', () => {
      const insertMention = vi.fn();
      const onSend = vi.fn();
      act(() => {
        root.render(
          <ChatComposer
            {...makeComposerProps({
              input: '@前',
              mentionOpen: true,
              mentionQuery: '前',
              mentionIndex: 0,
              insertMention,
              onSend,
            })}
          />,
        );
      });
      const textarea = container.querySelector('textarea') as HTMLTextAreaElement;

      act(() => {
        textarea.dispatchEvent(new Event('compositionstart', { bubbles: true }));
        textarea.dispatchEvent(new Event('compositionend', { bubbles: true }));
      });
      vi.advanceTimersByTime(50);
      act(() => {
        dispatchKeyDown(textarea, { key: 'Enter', keyCode: 13, isComposing: false });
        dispatchKeyDown(textarea, { key: 'Tab', keyCode: 9, isComposing: false });
      });
      expect(insertMention).not.toHaveBeenCalled();
      expect(onSend).not.toHaveBeenCalled();

      vi.advanceTimersByTime(100);
      act(() => {
        dispatchKeyDown(textarea, { key: 'Enter', keyCode: 13, isComposing: false });
      });
      expect(insertMention).toHaveBeenCalledTimes(1);
      expect(insertMention).toHaveBeenCalledWith('前端开发');
      expect(onSend).not.toHaveBeenCalled();
    });
  });
});
