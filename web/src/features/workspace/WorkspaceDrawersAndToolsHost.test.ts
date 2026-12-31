import { describe, expect, it } from 'vitest';
import type { Agent, Thread } from '@/types/musedesk';
import { resolveShareEmployeeGreeting, WorkspaceDrawersAndToolsHost } from './WorkspaceDrawersAndToolsHost';
import { WorkspaceModalsHost } from './WorkspaceModalsHost';

type Msg = Thread['messages'][number];

function makeAgent(id: string): Agent {
  return {
    id,
    rawId: id,
    hostId: 'h1',
    name: '前端工程师',
    role: 'Web',
    engine: 'codex',
    grad: 1,
    status: 'idle',
    workspace: '/tmp/ws',
    permissionMode: 'ask',
  };
}

function makeMsg(id: string, from: string, text: string): Msg {
  return { id, from, text, ts: 1700000000000 };
}

function makeThread(overrides: Partial<Thread> = {}): Thread {
  const id = overrides.id ?? 'th_1';
  return {
    id,
    rawId: id,
    type: 'dm',
    hostId: 'h1',
    name: 'DM',
    agentId: 'a1',
    members: [],
    lead: '',
    workspace: '/tmp/ws',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
    ...overrides,
  };
}

describe('WorkspaceDrawersAndToolsHost (pure Node)', () => {
  it('resolveShareEmployeeGreeting returns empty when targetAgent is missing or no matching DM exists', () => {
    const target = makeAgent('a1');
    const threads: Thread[] = [
      makeThread({ id: 'g1', type: 'group', agentId: 'a1', messages: [makeMsg('m1', 'a1', '群内欢迎')] }),
      makeThread({ id: 'dm_other', type: 'dm', agentId: 'a2', messages: [makeMsg('m2', 'a2', '别人欢迎')] }),
    ];
    expect(resolveShareEmployeeGreeting(threads, null)).toBe('');
    expect(resolveShareEmployeeGreeting(threads, undefined)).toBe('');
    expect(resolveShareEmployeeGreeting(threads, target)).toBe('');
  });

  it('skips system/user messages, filters legacy default welcome text, and returns first valid custom greeting', () => {
    const target = makeAgent('a1');

    const onlySysUser: Thread[] = [
      makeThread({
        id: 'dm_1',
        agentId: 'a1',
        messages: [makeMsg('m1', 'system', '已上线'), makeMsg('m2', 'user', '你好')],
      }),
    ];
    expect(resolveShareEmployeeGreeting(onlySysUser, target)).toBe('');

    const legacyWelcome: Thread[] = [
      makeThread({
        id: 'dm_2',
        agentId: 'a1',
        messages: [
          makeMsg('m1', 'system', '会话建立'),
          makeMsg('m2', 'a1', '你好，我是 小美，当前由 Codex 驱动。'),
          makeMsg('m3', 'a1', '后续自定义回复不应替代首条检查'),
        ],
      }),
    ];
    expect(resolveShareEmployeeGreeting(legacyWelcome, target)).toBe('');

    const customGreeting: Thread[] = [
      makeThread({
        id: 'dm_3',
        agentId: 'a1',
        messages: [
          makeMsg('m1', 'system', '会话建立'),
          makeMsg('m2', 'user', '先介绍一下自己'),
          makeMsg('m3', 'a1', '我是专注前端架构拆瘦的工程搭档，发我文件路径即可开工。'),
          makeMsg('m4', 'a1', '第二条消息'),
        ],
      }),
    ];
    expect(resolveShareEmployeeGreeting(customGreeting, target)).toBe(
      '我是专注前端架构拆瘦的工程搭档，发我文件路径即可开工。',
    );
  });

  it('exports both WorkspaceDrawersAndToolsHost and WorkspaceModalsHost components', () => {
    expect(typeof WorkspaceDrawersAndToolsHost).toBe('function');
    expect(typeof WorkspaceModalsHost).toBe('function');
  });
});
