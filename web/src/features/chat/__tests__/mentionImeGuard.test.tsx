import { createRef, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookState = {
  cells: [] as Array<{ value: unknown }>,
  cursor: 0,
};

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) {
        hookState.cells[idx] = { value: typeof initial === 'function' ? (initial as () => unknown)() : initial };
      }
      const setState = (next: unknown) => {
        hookState.cells[idx].value =
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookState.cells[idx].value) : next;
      };
      return [hookState.cells[idx].value, setState];
    },
    useRef: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: { current: initial } };
      return hookState.cells[idx].value;
    },
    useMemo: <T,>(fn: () => T) => fn(),
    useCallback: <T,>(fn: T) => fn,
    useEffect: () => {},
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN' as const,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

import {
  IME_POST_COMPOSITION_GUARD_MS,
  isImeComposingKeyEvent,
  MentionMirrorTextarea,
  shouldSuppressImeConfirmKey,
} from '@/features/chat/MentionMirrorTextarea';
import { ChatComposer, type ChatComposerProps } from '@/features/composer/ChatComposer';
import type { Agent, Host, Thread } from '@/types/musedesk';

type AnyEl = ReactElement<Record<string, unknown>>;

function findTextarea(node: ReactNode): AnyEl | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findTextarea(child);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const el = node as AnyEl;
  if (el.type === 'textarea') return el;
  if (el.type === MentionMirrorTextarea) {
    return findTextarea(MentionMirrorTextarea(el.props as unknown as Parameters<typeof MentionMirrorTextarea>[0]));
  }
  return findTextarea(el.props?.children as ReactNode);
}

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

function makeKeyEvent(opts: { key: string; keyCode?: number; isComposing?: boolean; shiftKey?: boolean }) {
  let defaultPrevented = false;
  return {
    key: opts.key,
    shiftKey: Boolean(opts.shiftKey),
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    get defaultPrevented() {
      return defaultPrevented;
    },
    preventDefault: () => {
      defaultPrevented = true;
    },
    nativeEvent: {
      key: opts.key,
      keyCode: opts.keyCode ?? 0,
      isComposing: Boolean(opts.isComposing),
    },
    currentTarget: { selectionStart: 0, selectionEnd: 0, value: '' },
  };
}

describe('IME confirm key guard (macOS WeChat / Sogou / Safari Enter fix)', () => {
  it('pure helpers enforce all 4 IME suppression rules and exact 120ms boundary', () => {
    expect(isImeComposingKeyEvent({ key: 'Enter', isComposing: true })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Enter', keyCode: 229 })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Process', keyCode: 0 })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false })).toBe(false);

    expect(
      shouldSuppressImeConfirmKey({ key: 'Enter', keyCode: 13, isComposing: false, composingRef: true, lastCompositionEndAt: 0, now: 1000 }),
    ).toBe(true);
    expect(
      shouldSuppressImeConfirmKey({ key: 'Enter', keyCode: 229, isComposing: false, composingRef: false, lastCompositionEndAt: 0, now: 1000 }),
    ).toBe(true);
    expect(
      shouldSuppressImeConfirmKey({ key: 'Process', keyCode: 0, isComposing: false, composingRef: false, lastCompositionEndAt: 0, now: 1000 }),
    ).toBe(true);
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
      shouldSuppressImeConfirmKey({ key: 'Tab', keyCode: 9, isComposing: false, composingRef: false, lastCompositionEndAt: 1000, now: 1050 }),
    ).toBe(true);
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
    expect(
      shouldSuppressImeConfirmKey({ key: 'Backspace', keyCode: 8, isComposing: false, composingRef: false, lastCompositionEndAt: 1000, now: 1010 }),
    ).toBe(false);
  });

  describe('ChatComposer + MentionMirrorTextarea handler interaction (pure Node)', () => {
    beforeEach(() => {
      hookState.cells = [];
      hookState.cursor = 0;
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-31T01:00:00.000Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function mountTextarea(props: ChatComposerProps) {
      hookState.cursor = 0;
      const ta = findTextarea(ChatComposer(props));
      expect(ta).not.toBeNull();
      return ta!;
    }

    it('blocks Enter during composition, keyCode=229, key=Process, and <120ms after compositionend, then sends at >=120ms', () => {
      const onSend = vi.fn();
      const ta = mountTextarea(makeComposerProps({ onSend }));
      const onCompStart = ta.props.onCompositionStart as () => void;
      const onCompEnd = ta.props.onCompositionEnd as (e: { currentTarget: { selectionStart: number; value: string } }) => void;
      const onKeyDown = ta.props.onKeyDown as (e: ReturnType<typeof makeKeyEvent>) => void;

      onCompStart();
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false }));
      expect(onSend).not.toHaveBeenCalled();

      onCompEnd({ currentTarget: { selectionStart: 4, value: '你好' } });
      vi.advanceTimersByTime(30);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false }));
      expect(onSend).not.toHaveBeenCalled();

      vi.advanceTimersByTime(200);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 229, isComposing: false }));
      onKeyDown(makeKeyEvent({ key: 'Process', keyCode: 0, isComposing: false }));
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: true }));
      expect(onSend).not.toHaveBeenCalled();

      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false }));
      expect(onSend).toHaveBeenCalledTimes(1);
    });

    it('blocks @mention popup Enter/Tab confirmation during post-compositionend window and confirms once >=120ms', () => {
      const insertMention = vi.fn();
      const onSend = vi.fn();
      const ta = mountTextarea(
        makeComposerProps({
          input: '@前',
          mentionOpen: true,
          mentionQuery: '前',
          mentionIndex: 0,
          insertMention,
          onSend,
        }),
      );
      const onCompStart = ta.props.onCompositionStart as () => void;
      const onCompEnd = ta.props.onCompositionEnd as (e: { currentTarget: { selectionStart: number; value: string } }) => void;
      const onKeyDown = ta.props.onKeyDown as (e: ReturnType<typeof makeKeyEvent>) => void;

      onCompStart();
      onCompEnd({ currentTarget: { selectionStart: 2, value: '@前' } });
      vi.advanceTimersByTime(50);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false }));
      onKeyDown(makeKeyEvent({ key: 'Tab', keyCode: 9, isComposing: false }));
      expect(insertMention).not.toHaveBeenCalled();
      expect(onSend).not.toHaveBeenCalled();

      vi.advanceTimersByTime(100);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false }));
      expect(insertMention).toHaveBeenCalledTimes(1);
      expect(insertMention).toHaveBeenCalledWith('前端开发');
      expect(onSend).not.toHaveBeenCalled();
    });
  });
});
