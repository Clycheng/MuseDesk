import { describe, expect, it } from 'vitest';
import type { Agent, Thread } from '@/types/musedesk';
import {
  buildDefaultThreadOptions,
  extractFeishuFormSync,
  extractWeixinQrPayload,
  formatChannelThreadLabel,
  mapWeixinPollDecision,
  QUICK_SLASH_COMMANDS,
  resolveChannelStatusPill,
} from './channelsModalLogic';

const pickZh = (zh: string, _en: string) => zh;

describe('channelsModalLogic', () => {
  it('maps all five channel status pill states accurately', () => {
    expect(resolveChannelStatusPill(undefined, pickZh)).toMatchObject({ kind: 'unlinked', label: '未接入' });
    expect(resolveChannelStatusPill({ kind: 'weixin', enabled: false, configured: true, state: 'disabled' }, pickZh).kind).toBe('unlinked');
    expect(resolveChannelStatusPill({ kind: 'weixin', enabled: true, configured: false, state: 'connected' }, pickZh).kind).toBe('unlinked');
    expect(resolveChannelStatusPill({ kind: 'weixin', enabled: true, configured: true, state: 'connected' }, pickZh)).toMatchObject({ kind: 'connected', label: '已连通', showDot: true });
    expect(resolveChannelStatusPill({ kind: 'feishu', enabled: true, configured: true, state: 'connecting' }, pickZh)).toMatchObject({ kind: 'connecting', label: '连接中', showSpinner: true });
    expect(resolveChannelStatusPill({ kind: 'feishu', enabled: true, configured: true, state: 'error' }, pickZh)).toMatchObject({ kind: 'error', label: '异常' });
    expect(resolveChannelStatusPill({ kind: 'feishu', enabled: true, configured: true, state: 'disconnected' }, pickZh)).toMatchObject({ kind: 'paused', label: '已暂停' });
    expect(QUICK_SLASH_COMMANDS).toContain('/agents');
  });

  it('formats group and DM thread labels and builds default options', () => {
    const agents: Agent[] = [
      { id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: '林深', role: 'Dev', engine: 'Codex', grad: 1, workspace: '/code', status: 'idle' },
    ];
    const threads: Thread[] = [
      { id: 'h1:g1', rawId: 'g1', hostId: 'h1', type: 'group', name: '项目群', agentId: '', members: [], lead: '', workspace: '/code', changes: 0, writer: null, typing: [], messages: [] },
      { id: 'h1:t1', rawId: 't1', hostId: 'h1', type: 'dm', name: '林深', agentId: 'h1:a1', members: ['h1:a1'], lead: 'h1:a1', workspace: '/code', changes: 0, writer: null, typing: [], messages: [] },
      { id: 'h1:t2', rawId: 't2', hostId: 'h1', type: 'dm', name: '', agentId: 'h1:missing', members: [], lead: '', workspace: '/code', changes: 0, writer: null, typing: [], messages: [] },
    ];
    expect(formatChannelThreadLabel(threads[0], agents)).toBe('项目群 (群)');
    expect(formatChannelThreadLabel(threads[1], agents)).toBe('林深 · Codex');
    expect(formatChannelThreadLabel(threads[2], agents)).toBe('t2');
    expect(buildDefaultThreadOptions(threads, agents, pickZh)).toEqual([
      { value: '', label: '自动选择首个对话' },
      { value: 'g1', label: '项目群 (群)' },
      { value: 't1', label: '林深 · Codex' },
      { value: 't2', label: 't2' },
    ]);
  });

  it('syncs Feishu/Lark form state and parses WeChat QR payloads', () => {
    expect(extractFeishuFormSync({})).toBeNull();
    expect(extractFeishuFormSync({ feishu: { enabled: false, appId: '', hasAppSecret: false, domain: 'feishu' } })).toEqual({
      enabled: true, appId: undefined, domain: 'feishu',
    });
    expect(extractFeishuFormSync({ feishu: { enabled: false, appId: 'cli_9', hasAppSecret: true, domain: 'lark' } })).toEqual({
      enabled: false, appId: 'cli_9', domain: 'lark',
    });

    expect(extractWeixinQrPayload({ ok: false })).toEqual({ ok: false, error: '获取微信二维码失败' });
    expect(extractWeixinQrPayload({ ok: true, qrcode: 'q1', qrcodeImgUrl: 'https://img', baseUrl: 'https://base' })).toEqual({
      ok: true, data: { qrcode: 'q1', imgUrl: 'https://img', baseUrl: 'https://base' },
    });
  });

  it('maps all five WeChat QR poll state-machine branches', () => {
    expect(mapWeixinPollDecision({ kind: 'ignore' }, pickZh)).toBeNull();
    expect(mapWeixinPollDecision({ kind: 'wait' }, pickZh)).toBeNull();
    expect(mapWeixinPollDecision({ kind: 'error', error: 'timeout', retrying: true }, pickZh)).toEqual({
      nextState: undefined, msg: '扫码状态检查暂遇波动（timeout），正在自动重试…',
    });
    expect(mapWeixinPollDecision({ kind: 'error', error: 'fatal', retrying: false }, pickZh)).toEqual({
      nextState: 'error', msg: 'fatal',
    });
    expect(mapWeixinPollDecision({ kind: 'scaned' }, pickZh)?.nextState).toBe('scaned');
    expect(mapWeixinPollDecision({ kind: 'confirmed' }, pickZh)).toMatchObject({ nextState: 'confirmed', applySnap: true });
    expect(mapWeixinPollDecision({ kind: 'expired' }, pickZh)?.nextState).toBe('expired');
  });
});
