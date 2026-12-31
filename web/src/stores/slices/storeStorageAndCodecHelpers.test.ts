import { describe, expect, it } from 'vitest';
import type { Agent, Thread } from '@/types/musedesk';
import * as storeHelpers from './storeHelpers';
import * as codecHelpers from './storeStorageAndCodecHelpers';

const REEXPORTED_NAMES = [
  'arrayBufferToBase64',
  'base64ToBytes',
  'isNodeVersionBelow',
  'safeGetLocalStorage',
  'safeSetLocalStorage',
  'readStateStorageKey',
  'loadHostReadState',
  'saveHostReadState',
  'loadHostSelectedWorkspaceId',
  'saveHostSelectedWorkspaceId',
  'shouldPushBrowserNotification',
  'getNotificationLang',
  'resolveThreadDisplayName',
  'scopedThreadKey',
  'stripHostScope',
  'scopeAgentId',
  'resolveRawThreadId',
] as const;

describe('Wave 8H: storeStorageAndCodecHelpers decomposition & pure-Node regression', () => {
  it('re-exports all 17 stateless helpers identically from storeHelpers.ts', () => {
    for (const name of REEXPORTED_NAMES) {
      expect(storeHelpers[name]).toBe(codecHelpers[name]);
    }
  });

  it('round-trips arbitrary binary buffers via arrayBufferToBase64 and base64ToBytes', () => {
    const src = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) src[i] = i;
    const b64 = codecHelpers.arrayBufferToBase64(src.buffer);
    const decoded = codecHelpers.base64ToBytes(b64);
    expect(decoded.length).toBe(256);
    expect(Array.from(decoded)).toEqual(Array.from(src));
  });

  it('compares semver boundaries accurately in isNodeVersionBelow', () => {
    expect(codecHelpers.isNodeVersionBelow(undefined, 0, 6, 84)).toBe(false);
    expect(codecHelpers.isNodeVersionBelow('dev', 0, 6, 84)).toBe(false);
    expect(codecHelpers.isNodeVersionBelow('v0.6.83', 0, 6, 84)).toBe(true);
    expect(codecHelpers.isNodeVersionBelow('0.6.84', 0, 6, 84)).toBe(false);
    expect(codecHelpers.isNodeVersionBelow('V0.7.0', 0, 6, 84)).toBe(false);
    expect(codecHelpers.isNodeVersionBelow('0.5.99', 0, 6, 0)).toBe(true);
  });

  it('handles host scoping, raw thread resolution, display names, and SSR-safe storage fallbacks', () => {
    expect(codecHelpers.scopedThreadKey('h1', 'grp-1')).toBe('h1:grp-1');
    expect(codecHelpers.scopedThreadKey('h1', 'h1:grp-1')).toBe('h1:grp-1');
    expect(codecHelpers.scopedThreadKey('h1', '')).toBe('');
    expect(codecHelpers.stripHostScope('h1', 'h1:a1')).toBe('a1');
    expect(codecHelpers.stripHostScope('h1', 'a1')).toBe('a1');
    expect(codecHelpers.scopeAgentId('h1', 'a1')).toBe('h1:a1');
    expect(codecHelpers.scopeAgentId('h1', 'h1:a1')).toBe('h1:a1');

    const agent: Agent = {
      id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: '前端工程师', role: 'FE',
      engine: 'Claude', status: 'idle', grad: 0, workspace: '/repo',
    };
    const dm: Thread = {
      id: 'h1:dm-a1', rawId: 'dm-a1', hostId: 'h1', type: 'dm', name: 'fallback',
      agentId: 'h1:a1', members: ['h1:a1'], lead: '', workspace: '/repo', changes: 0, writer: null, typing: [], messages: [],
    };
    const group: Thread = { ...dm, id: 'h1:grp-1', rawId: 'grp-1', type: 'group', name: '核心群' };

    expect(codecHelpers.resolveRawThreadId([dm, group], 'h1:grp-1')).toBe('grp-1');
    expect(codecHelpers.resolveRawThreadId([dm], 'h1:unknown-9')).toBe('unknown-9');
    expect(codecHelpers.resolveThreadDisplayName(dm, [agent])).toBe('前端工程师');
    expect(codecHelpers.resolveThreadDisplayName(group, [agent])).toBe('核心群');
    expect(codecHelpers.resolveThreadDisplayName(undefined, [agent])).toBe('MuseDesk');

    expect(codecHelpers.readStateStorageKey(undefined, 'h1')).toBe('musedesk.readState.v1:self-hosted:h1');
    expect(codecHelpers.readStateStorageKey('u1', 'h1')).toBe('musedesk.readState.v1:u1:h1');
    expect(codecHelpers.safeGetLocalStorage('any')).toBeNull();
    expect(codecHelpers.loadHostReadState('u1', 'h1')).toEqual({ map: {}, persisted: false });
    expect(codecHelpers.loadHostSelectedWorkspaceId('h1')).toBe('all');
    expect(codecHelpers.shouldPushBrowserNotification()).toBe(false);
  });
});
