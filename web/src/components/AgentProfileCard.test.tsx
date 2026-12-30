import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, Skill } from '@/types/musedesk';

interface HookCell {
  value: unknown;
  deps?: unknown[];
}

const hookState = {
  cells: [] as HookCell[],
  cursor: 0,
};

function depsChanged(prev?: unknown[], next?: unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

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
    useMemo: <T,>(fn: () => T, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: fn(), deps };
      }
      return hookState.cells[idx].value as T;
    },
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

import { AgentProfileCard, type AgentProfileCardProps } from './AgentProfileCard';
import {
  buildSkillLookup,
  friendlyFallbackSkillLabel,
  mergeProfileSkills,
  ProfileInstructionsBlock,
  type ProfileInstructionsBlockProps,
  ProfileSkillChips,
  type ProfileSkillChipsProps,
} from './AgentProfileCardSections';
import {
  AgentProfileDrawerCard,
  type AgentProfileDrawerCardProps,
  ProfilePromptRows,
  type ProfilePromptRowsProps,
} from './AgentProfileCardViews';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  hookState.cells = [];
  hookState.cursor = 0;
}

function renderCard(props: AgentProfileCardProps) {
  hookState.cursor = 0;
  return AgentProfileCard(props);
}

function expandKnown(node: ReactNode): ReactNode {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expandKnown);
  if (isValidElement(node)) {
    if (node.type === AgentProfileDrawerCard) {
      return expandKnown(AgentProfileDrawerCard(node.props as AgentProfileDrawerCardProps));
    }
    if (node.type === ProfilePromptRows) {
      return expandKnown(ProfilePromptRows(node.props as ProfilePromptRowsProps));
    }
    if (node.type === ProfileInstructionsBlock) {
      return expandKnown(ProfileInstructionsBlock(node.props as ProfileInstructionsBlockProps));
    }
    if (node.type === ProfileSkillChips) {
      return expandKnown(ProfileSkillChips(node.props as ProfileSkillChipsProps));
    }
    const props = node.props as { children?: ReactNode };
    if (props.children !== undefined) {
      return { ...node, props: { ...props, children: expandKnown(props.children) } };
    }
  }
  return node;
}

function collectText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (isValidElement(node)) return collectText((node.props as { children?: ReactNode }).children);
  return '';
}

function findByTestId(node: ReactNode, testId: string): AnyEl | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findByTestId(item, testId);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props['data-testid'] === testId) return node as AnyEl;
    return findByTestId(props.children as ReactNode, testId);
  }
  return null;
}

function findAllButtons(node: ReactNode, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAllButtons(item, out);
    return out;
  }
  if (isValidElement(node)) {
    if (node.type === 'button') out.push(node as AnyEl);
    findAllButtons((node.props as { children?: ReactNode }).children, out);
  }
  return out;
}

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'agent-1',
    rawId: 'agent-1',
    hostId: 'host-1',
    name: '增长分析师',
    role: '商业分析',
    engine: 'Codex',
    grad: 1,
    workspace: '/work/growth',
    status: 'idle',
    profile: {
      summary: '专注竞品拆解与转化漏斗诊断',
      instructions: '第一行规程\n第二行规程\n第三行规程\n第四行超长工作规程用于触发折叠与展开按钮展示。',
      strengths: ['漏斗分析', '竞品调研'],
      examplePrompts: ['梳理本周核心转化漏斗', '对比前 3 名竞品定价'],
      skillRefs: [
        { id: 'market-research', source: 'official' },
        { id: 'custom-sql', source: 'private' },
      ],
      boundSkills: ['Market-Research', 'disabled-tool'],
    },
    ...overrides,
  };
}

const SAMPLE_SKILLS: Skill[] = [
  { name: 'market-research', displayName: '竞品与行业调研', description: '私有同名', source: 'private', enabled: true },
  { name: 'market-research', displayName: '官方市场调研', description: '官方版', source: 'official', enabled: true },
  { name: 'disabled-tool', displayName: '已关闭工具', description: '停用', source: 'private', enabled: false },
];

describe('AgentProfileCard', () => {
  beforeEach(() => {
    resetHooks();
  });

  it('merges skillRefs + boundSkills with case-insensitive deduplication and prioritizes official skills', () => {
    const merged = mergeProfileSkills(makeAgent().profile);
    expect(merged).toEqual([
      { id: 'market-research', source: 'official' },
      { id: 'custom-sql', source: 'private' },
      { id: 'disabled-tool' },
    ]);

    const lookup = buildSkillLookup(SAMPLE_SKILLS);
    expect(lookup.byName.get('market-research')?.source).toBe('official');
    expect(lookup.byKey.get('official:market-research')?.displayName).toBe('官方市场调研');
    expect(friendlyFallbackSkillLabel('custom_sql-helper')).toBe('Custom Sql Helper');
  });

  it('renders welcome variant with share button, official/disabled/missing skill chips, and expandable instructions', () => {
    const onShareProfile = vi.fn();
    const onEditProfile = vi.fn();
    const props: AgentProfileCardProps = {
      agent: makeAgent(),
      variant: 'welcome',
      uiMode: 'simple',
      skills: SAMPLE_SKILLS,
      onShareProfile,
      onEditProfile,
    };

    let tree = expandKnown(renderCard(props));
    const shareBtn = findByTestId(tree, 'welcome-share-employee-btn');
    expect(shareBtn).not.toBeNull();
    (shareBtn?.props.onClick as () => void)();
    expect(onShareProfile).toHaveBeenCalledTimes(1);

    const text = collectText(tree);
    expect(text).toContain('官方市场调研');
    expect(text).toContain('Custom Sql');
    expect(text).toContain('未就绪');
    expect(text).toContain('已关闭工具');
    expect(text).toContain('未启用');

    const instView = findByTestId(tree, 'profile-instructions-view');
    expect(instView).not.toBeNull();
    const expandBtn = findAllButtons(instView).find((b) => collectText(b).includes('展开全文'));
    expect(expandBtn).toBeDefined();
    (expandBtn?.props.onClick as () => void)();

    tree = expandKnown(renderCard(props));
    const instViewExpanded = findByTestId(tree, 'profile-instructions-view');
    expect(collectText(instViewExpanded)).toContain('收起');
  });

  it('dispatches send and fill prompt modes and reflects canDirectSend vs busy/offline hints', () => {
    const onRunPrompt = vi.fn();
    const baseProps: AgentProfileCardProps = {
      agent: makeAgent(),
      variant: 'welcome',
      skills: SAMPLE_SKILLS,
      canDirectSend: true,
      onRunPrompt,
    };

    const directTree = expandKnown(renderCard(baseProps));
    expect(collectText(directTree)).toContain('点击直接发送');
    const btns = findAllButtons(directTree);
    const sendBtn = btns.find((b) => collectText(b).includes('梳理本周核心转化漏斗'));
    const fillBtn = btns.find((b) => b.props['aria-label'] === '仅填入输入框');
    expect(sendBtn).toBeDefined();
    expect(fillBtn).toBeDefined();
    (sendBtn?.props.onClick as () => void)();
    (fillBtn?.props.onClick as () => void)();
    expect(onRunPrompt).toHaveBeenNthCalledWith(1, '梳理本周核心转化漏斗', 'send');
    expect(onRunPrompt).toHaveBeenNthCalledWith(2, '梳理本周核心转化漏斗', 'fill');

    resetHooks();
    const busyTree = expandKnown(renderCard({ ...baseProps, canDirectSend: false, disabledReason: 'busy' }));
    expect(collectText(busyTree)).toContain('Agent 忙碌中 · 点击填入输入框');

    resetHooks();
    const offlineTree = expandKnown(
      renderCard({ ...baseProps, uiMode: 'simple', canDirectSend: false, disabledReason: 'offline' }),
    );
    expect(collectText(offlineTree)).toContain('电脑离线 · 点击填入输入框');
  });

  it('renders drawer variant for populated profile and empty-profile edit prompt in both variants', () => {
    const onEditProfile = vi.fn();
    const populatedDrawer = expandKnown(
      renderCard({
        agent: makeAgent(),
        variant: 'drawer',
        skills: SAMPLE_SKILLS,
        onEditProfile,
      }),
    );
    expect(collectText(populatedDrawer)).toContain('专注竞品拆解与转化漏斗诊断');
    expect(findByTestId(populatedDrawer, 'profile-instructions-view')).not.toBeNull();
    expect(collectText(populatedDrawer)).toContain('示例指令');

    resetHooks();
    const emptyAgent = makeAgent({ id: 'agent-empty', profile: {} });
    const emptyDrawer = expandKnown(
      renderCard({
        agent: emptyAgent,
        variant: 'drawer',
        onEditProfile,
      }),
    );
    expect(collectText(emptyDrawer)).toContain('还没有能力名片');
    const drawerEditBtn = findAllButtons(emptyDrawer).find((b) => collectText(b).includes('补充能力名片'));
    expect(drawerEditBtn).toBeDefined();
    (drawerEditBtn?.props.onClick as () => void)();
    expect(onEditProfile).toHaveBeenCalledTimes(1);

    resetHooks();
    const emptyWelcome = expandKnown(
      renderCard({
        agent: emptyAgent,
        variant: 'welcome',
        uiMode: 'simple',
        onEditProfile,
      }),
    );
    expect(collectText(emptyWelcome)).toContain('在下方直接派活开聊');
    const welcomeEditBtn = findAllButtons(emptyWelcome).find((b) => collectText(b).includes('补充员工简历'));
    expect(welcomeEditBtn).toBeDefined();
    (welcomeEditBtn?.props.onClick as () => void)();
    expect(onEditProfile).toHaveBeenCalledTimes(2);
  });
});
