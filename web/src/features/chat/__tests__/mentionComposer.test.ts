import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MentionMirrorTextarea } from '@/features/chat/MentionMirrorTextarea';
import {
  MENTION_ALL_TOKEN,
  applyMentionInsertion,
  computeAtomicMentionKeyDown,
  findActiveMentionQuery,
  findMentionRanges,
  hasBroadcastAllInInput,
  matchesMentionAllQuery,
} from '@/features/chat/mentionComposer';
import { ChatComposer, type ChatComposerProps } from '@/features/composer/ChatComposer';
import type { Agent, Host, Thread } from '@/types/musedesk';

describe('mentionComposer', () => {
  describe('findActiveMentionQuery', () => {
    it('detects @query at arbitrary mid-string cursor positions', () => {
      const text = '你好 @测试 请看下进度';
      // Cursor right after "@测试" (index 6)
      expect(findActiveMentionQuery(text, 6)).toEqual({
        start: 3,
        end: 6,
        query: '测试',
      });
      // Cursor right after "@" (index 4)
      expect(findActiveMentionQuery(text, 4)).toEqual({
        start: 3,
        end: 4,
        query: '',
      });
      // Cursor after space following "@测试 " (index 7)
      expect(findActiveMentionQuery(text, 7)).toBeNull();
    });

    it('detects @query at start of string or right after newline, rejects emails', () => {
      expect(findActiveMentionQuery('@all', 4)).toEqual({ start: 0, end: 4, query: 'all' });
      expect(findActiveMentionQuery('第一行\n@全体 后面', 7)).toEqual({ start: 4, end: 7, query: '全体' });
      expect(findActiveMentionQuery('foo@bar baz', 7)).toBeNull();
    });
  });

  describe('applyMentionInsertion', () => {
    it('replaces active mid-string @query in-place and returns exact cursor after trailing space', () => {
      const res = applyMentionInsertion('你好 @测 请看下', 5, '测试工程师');
      expect(res.text).toBe('你好 @测试工程师  请看下');
      expect(res.cursorPos).toBe('你好 @测试工程师 '.length);
    });

    it('inserts @全体成员 at cursor when no active @query exists (adding leading space if needed)', () => {
      const res = applyMentionInsertion('请同步进度', 5, MENTION_ALL_TOKEN);
      expect(res.text).toBe('请同步进度 @全体成员 ');
      expect(res.cursorPos).toBe(res.text.length);

      const mid = applyMentionInsertion('你好 世界', 3, MENTION_ALL_TOKEN);
      expect(mid.text).toBe('你好 @全体成员 世界');
      expect(mid.cursorPos).toBe('你好 @全体成员 '.length);
    });
  });

  describe('findMentionRanges & prefix disambiguation', () => {
    it('matches longer member names before shorter prefixes and supports multi-word names', () => {
      const members = ['测试', '测试工程师', 'Product Manager', 'Dev'];
      const text = '请 @测试工程师 和 @Product Manager 还有 @测试 与 @Developer 一起看';
      const ranges = findMentionRanges(text, members);
      expect(ranges).toEqual([
        { start: 2, end: 8, label: '@测试工程师', isAll: false },
        { start: 11, end: 27, label: '@Product Manager', isAll: false },
        { start: 31, end: 34, label: '@测试', isAll: false },
      ]);
    });

    it('distinguishes broadcast-all ranges and ignores code/email false positives', () => {
      const text = '@全体成员 抄送 @所有人 和 @All! 忽略 foo@all.com @alley `@all`\n```\n@全体成员\n```';
      const ranges = findMentionRanges(text, ['Dev']);
      expect(ranges.map((r) => ({ label: r.label, isAll: r.isAll }))).toEqual([
        { label: '@全体成员', isAll: true },
        { label: '@所有人', isAll: true },
        { label: '@All', isAll: true },
      ]);
    });
  });

  describe('hasBroadcastAllInInput & matchesMentionAllQuery', () => {
    it('matches valid broadcast tokens and guards against false positives', () => {
      expect(hasBroadcastAllInInput('@全体成员 请看')).toBe(true);
      expect(hasBroadcastAllInInput('请 @所有人 评审')).toBe(true);
      expect(hasBroadcastAllInInput('请 @all 看下')).toBe(true);
      expect(hasBroadcastAllInInput('@ALL!')).toBe(true);
      expect(hasBroadcastAllInInput('foo@all.com')).toBe(false);
      expect(hasBroadcastAllInInput('@alley')).toBe(false);
      expect(hasBroadcastAllInInput('user@all')).toBe(false);
      expect(hasBroadcastAllInInput('`@all`')).toBe(false);
      expect(hasBroadcastAllInInput('```\n@全体成员\n```')).toBe(false);
    });

    it('matches popup queries for mention-all option', () => {
      expect(matchesMentionAllQuery('')).toBe(true);
      expect(matchesMentionAllQuery('全体')).toBe(true);
      expect(matchesMentionAllQuery('所有')).toBe(true);
      expect(matchesMentionAllQuery('ALL')).toBe(true);
      expect(matchesMentionAllQuery('every')).toBe(true);
      expect(matchesMentionAllQuery('前端')).toBe(false);
    });
  });

  describe('computeAtomicMentionKeyDown', () => {
    const members = ['测试', '测试工程师', 'Product Manager'];

    it('atomically deletes @Member + trailing space on Backspace', () => {
      const text = '你好 @测试工程师 请看';
      // Caret right after trailing space at index 10
      const res = computeAtomicMentionKeyDown(text, 10, 10, 'Backspace', members);
      expect(res).toEqual({
        handled: true,
        text: '你好 请看',
        cursorPos: 3,
      });

      // Caret directly at range.end (index 9, before space)
      const resAtEnd = computeAtomicMentionKeyDown(text, 9, 9, 'Backspace', members);
      expect(resAtEnd).toEqual({
        handled: true,
        text: '你好  请看',
        cursorPos: 3,
      });
    });

    it('atomically deletes multi-word and @全体成员 tokens on Backspace and Delete', () => {
      const multi = '@Product Manager check this';
      const delRes = computeAtomicMentionKeyDown(multi, 0, 0, 'Delete', members);
      expect(delRes).toEqual({
        handled: true,
        text: 'check this',
        cursorPos: 0,
      });

      const allText = 'Hi @全体成员 ready';
      const bsRes = computeAtomicMentionKeyDown(allText, 9, 9, 'Backspace', members);
      expect(bsRes).toEqual({
        handled: true,
        text: 'Hi ready',
        cursorPos: 3,
      });
    });

    it('jumps cleanly across mention ranges on ArrowLeft and ArrowRight', () => {
      const text = 'Hi @Product Manager go';
      // Range is [3, 19)
      expect(computeAtomicMentionKeyDown(text, 19, 19, 'ArrowLeft', members)).toEqual({
        handled: true,
        cursorPos: 3,
      });
      expect(computeAtomicMentionKeyDown(text, 3, 3, 'ArrowRight', members)).toEqual({
        handled: true,
        cursorPos: 19,
      });
      // Non-collapsed selection is left to native browser behavior
      expect(computeAtomicMentionKeyDown(text, 3, 10, 'Backspace', members)).toEqual({
        handled: false,
      });
    });
  });

  describe('MentionMirrorTextarea & ChatComposer mention-all UI wiring', () => {
    const mockHost: Host = {
      id: 'h1',
      name: 'Mac',
      kind: 'mac',
      os: 'darwin',
      arch: 'arm64',
      status: 'online',
      engines: {},
      usage: {},
    };
    const makeAgent = (id: string, name: string): Agent => ({
      id,
      rawId: id,
      hostId: 'h1',
      name,
      role: 'Engineer',
      engine: 'codex',
      grad: 0,
      status: 'idle',
      workspace: '/tmp',
    });
    const fourAgents = [
      makeAgent('h1:a1', '负责人'),
      makeAgent('h1:a2', '测试'),
      makeAgent('h1:a3', '测试工程师'),
      makeAgent('h1:a4', '前端开发'),
    ];
    const mockGroup: Thread = {
      id: 'h1:g1',
      rawId: 'g1',
      hostId: 'h1',
      type: 'group',
      name: '项目群',
      agentId: '',
      members: fourAgents.map((a) => a.id),
      lead: 'h1:a1',
      workspace: '/tmp',
      changes: 0,
      writer: null,
      typing: [],
      messages: [],
    };

    it('renders distinct amber and brand highlight pills in MentionMirrorTextarea', () => {
      const html = renderToStaticMarkup(
        createElement(MentionMirrorTextarea, {
          textareaRef: createRef<HTMLTextAreaElement>(),
          value: '@全体成员 请 @测试工程师 看下',
          enabled: true,
          memberNames: ['测试', '测试工程师'],
          onValueChange: () => {},
        }),
      );
      expect(html).toContain('data-testid="mention-mirror-layer"');
      expect(html).toContain('data-mention-pill="all"');
      expect(html).toContain('data-mention-pill="member"');
      expect(html).toContain('text-transparent');
    });

    it('renders @全体成员 option in popup and sequential wake hint when group has >=4 members', () => {
      const baseProps: ChatComposerProps = {
        activeHost: mockHost,
        activeThread: mockGroup,
        isSimple: false,
        input: '@全体成员 大家同步进度',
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
        mentionOpen: true,
        setMentionOpen: () => {},
        mentionQuery: '',
        setMentionQuery: () => {},
        mentionIndex: 0,
        setMentionIndex: () => {},
        mentionCandidates: fourAgents,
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
        agentById: (id) => fourAgents.find((a) => a.id === id),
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

      const html = renderToStaticMarkup(createElement(ChatComposer, baseProps));
      expect(html).toContain('data-testid="mention-option-all"');
      expect(html).toMatch(/通知全部 4 位成员|Notify all 4 members/);
      expect(html).toContain('data-testid="mention-all-hint"');
      expect(html).toMatch(/将依次唤醒 4 位成员|Will notify 4 members sequentially/);

      // Group with <4 members does NOT show the >=4 wake hint pill
      const smallGroupHtml = renderToStaticMarkup(
        createElement(ChatComposer, {
          ...baseProps,
          activeThread: { ...mockGroup, members: fourAgents.slice(0, 3).map((a) => a.id) },
        }),
      );
      expect(smallGroupHtml).not.toContain('data-testid="mention-all-hint"');
    });
  });
});
