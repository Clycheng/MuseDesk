import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import {
  AVATAR_PALETTE,
  extractAvatarGlyph,
  resolveAvatarGradIndex,
  stableHash32,
} from '@/lib/avatarIdentity';
import { GRADS } from '@/lib/constants';
import type { Agent } from '@/types/musedesk';

function makeAgent(id: string, name: string, grad = 0): Agent {
  return {
    id,
    rawId: id,
    hostId: 'h1',
    name,
    role: 'Engineer',
    engine: 'Claude Code',
    grad,
    workspace: '/code/app',
    status: 'idle',
  };
}

describe('avatarIdentity', () => {
  it('exposes 12 high-contrast palette entries while keeping GRADS length at 6', () => {
    expect(GRADS).toHaveLength(6);
    expect(AVATAR_PALETTE).toHaveLength(12);
    for (let i = 0; i < 6; i += 1) {
      expect(AVATAR_PALETTE[i]).toEqual(GRADS[i]);
    }
  });

  it('produces non-negative deterministic hashes and guards invalid explicitGrad values', () => {
    const h1 = stableHash32('a_1798161906749924000');
    const h2 = stableHash32('a_1798161906749924000');
    expect(h1).toBe(h2);
    expect(h1).toBeGreaterThanOrEqual(0);

    // Valid explicit grads within palette bounds are preserved
    expect(resolveAvatarGradIndex('agent-1', 0)).toBe(0);
    expect(resolveAvatarGradIndex('agent-1', 11)).toBe(11);

    // Invalid, negative, NaN, float, or out-of-range explicit grads safely fall back to hash index
    const fallback = resolveAvatarGradIndex('agent-1');
    for (const bad of [-1, -999, Number.NaN, Number.POSITIVE_INFINITY, 1.5, 12, 999, undefined, null]) {
      const idx = resolveAvatarGradIndex('agent-1', bad);
      expect(idx).toBe(fallback);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(AVATAR_PALETTE.length);
      expect(AVATAR_PALETTE[idx]).toBeDefined();
    }
  });

  it('strips brand and workspace prefixes to eliminate repeated M glyphs', () => {
    expect(extractAvatarGlyph('MuseDesk前端工程师')).toBe('前端');
    expect(extractAvatarGlyph('MuseDesk 负责人')).toBe('负责');
    expect(extractAvatarGlyph('MuseDesk产品经理')).toBe('产品');
    expect(extractAvatarGlyph('MuseDesk UI UX')).toBe('UI');
    expect(extractAvatarGlyph('UnitPulse 后端')).toBe('后端');
    expect(extractAvatarGlyph('顾言')).toBe('顾言');
    expect(extractAvatarGlyph('Alpha 架构师', 'Alpha')).toBe('架构');
    expect(extractAvatarGlyph('Apple', 'App')).toBe('AP');
    expect(extractAvatarGlyph('MuseDesk')).toBe('MU');
    expect(extractAvatarGlyph('')).toBe('?');
  });

  it('renders AgentAvatar as circle with crash-proof grad bounds and GroupAvatar as squircle hashed by threadId', () => {
    const agentHtml = renderToStaticMarkup(
      <AgentAvatar name="MuseDesk前端工程师" rawId="a_fe" grad={-42} size={40} />,
    );
    expect(agentHtml).toContain('data-avatar-shape="circle"');
    expect(agentHtml).toContain('rounded-full');
    expect(agentHtml).toContain('>前端<');

    const nanAgentHtml = renderToStaticMarkup(
      <AgentAvatar name="顾言" rawId="a_guyan" grad={Number.NaN} size={40} />,
    );
    expect(nanAgentHtml).toContain('data-avatar-shape="circle"');
    expect(nanAgentHtml).toContain('>顾言<');

    const sharedMembers = [makeAgent('a1', '顾言', 1), makeAgent('a2', '周航', 2)];
    // Two distinct groups sharing the exact same member list get squircle avatars hashed by threadId
    const groupA = renderToStaticMarkup(
      <GroupAvatar threadId="g_alpha_001" members={sharedMembers} fallbackName="MuseDesk项目" size={42} />,
    );
    const groupB = renderToStaticMarkup(
      <GroupAvatar threadId="g_beta_002" members={sharedMembers} fallbackName="MuseDesk研发" size={42} />,
    );
    expect(groupA).toContain('data-avatar-shape="squircle"');
    expect(groupA).toContain('rounded-[28%]');
    expect(groupA).toContain('>项目<');
    expect(groupB).toContain('data-avatar-shape="squircle"');
    expect(groupB).toContain('rounded-[28%]');
    expect(groupB).toContain('>研发<');

    // Group color depends on threadId rather than members (changing members keeps exact same grad)
    const groupAWithDifferentMembers = renderToStaticMarkup(
      <GroupAvatar threadId="g_alpha_001" members={[makeAgent('a9', '陈默', 5)]} fallbackName="MuseDesk项目" size={42} />,
    );
    const gradA = groupA.match(/data-avatar-grad="(\d+)"/)?.[1];
    const gradASameThread = groupAWithDifferentMembers.match(/data-avatar-grad="(\d+)"/)?.[1];
    const gradB = groupB.match(/data-avatar-grad="(\d+)"/)?.[1];
    expect(gradA).toBeDefined();
    expect(gradA).toBe(gradASameThread);
    expect(gradA).not.toBe(gradB);
  });
});
