import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';
import { AgentStrengthTags, GroupMembersSection } from './GroupMembersSection';

function makeAgent(id: string, name: string, strengths: string[] = []): Agent {
  return {
    id, rawId: `raw_${id}`, hostId: 'h1', name, role: '全栈开发', engine: 'Antigravity',
    grad: 0, status: 'idle', workspace: '/ws', profile: { summary: `${name}简介`, strengths },
  };
}

function makeGroup(members: string[], lead: string): Thread {
  return {
    id: 'h1:g1', rawId: 'g1', hostId: 'h1', type: 'group', name: '核心研发群', agentId: '',
    workspace: '/ws', members, lead, changes: 0, writer: null, typing: [], messages: [],
  };
}

describe('GroupMembersSection & AgentStrengthTags (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('hides set-lead and remove buttons for the group lead and shows them for regular members', () => {
    const lead = makeAgent('a1', '组长小王', ['架构', '排障', 'Go', 'React', 'SQL']);
    const member = makeAgent('a2', '前端小李', ['TypeScript']);
    const outside = makeAgent('a3', '测试小张', ['回归']);

    const leadOnlyHtml = renderToStaticMarkup(
      <GroupMembersSection
        thread={makeGroup(['a1'], 'a1')}
        agents={[lead, member, outside]}
        hostAgents={[lead, member, outside]}
        isSimple={false}
        onClose={vi.fn()}
        onUpdateGroup={vi.fn()}
      />,
    );
    expect(leadOnlyHtml).toContain('组长');
    expect(leadOnlyHtml).not.toContain('设为组长');
    expect(leadOnlyHtml).not.toContain('移出');
    expect(leadOnlyHtml).toContain('+2');
    expect(leadOnlyHtml).toContain('拉 前端小李 进群');

    const withMemberHtml = renderToStaticMarkup(
      <GroupMembersSection
        thread={makeGroup(['a1', 'a2'], 'a1')}
        agents={[lead, member, outside]}
        hostAgents={[lead, member, outside]}
        isSimple={false}
        onClose={vi.fn()}
        onUpdateGroup={vi.fn()}
      />,
    );
    expect(withMemberHtml).toContain('设为组长');
    expect(withMemberHtml).toContain('移出');
    expect(withMemberHtml).toContain('拉 测试小张 进群');
    expect(withMemberHtml).not.toContain('拉 前端小李 进群');
  });

  it('renders empty state when all host agents are already in the group and handles empty strengths', () => {
    const a1 = makeAgent('a1', '成员甲');
    const geekHtml = renderToStaticMarkup(
      <GroupMembersSection
        thread={makeGroup(['a1'], 'a1')}
        agents={[a1]}
        hostAgents={[a1]}
        isSimple={false}
        onClose={vi.fn()}
        onUpdateGroup={vi.fn()}
      />,
    );
    expect(geekHtml).toContain('当前主机的所有 Agent 都在群里了');

    const simpleHtml = renderToStaticMarkup(
      <GroupMembersSection
        thread={makeGroup(['a1'], 'a1')}
        agents={[a1]}
        hostAgents={[a1]}
        isSimple
        onClose={vi.fn()}
        onUpdateGroup={vi.fn()}
      />,
    );
    expect(simpleHtml).toContain('团队成员都已在群里了');
    expect(renderToStaticMarkup(<AgentStrengthTags strengths={[]} />)).toBe('');
  });
});
