import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_LIMITS } from '@/lib/constants';
import type { AgentProfile, Host, Skill, SkillRef } from '@/types/musedesk';

interface HookCell {
  value: unknown;
  deps?: unknown[];
  cleanup?: () => void;
}

const hookState = {
  cells: [] as HookCell[],
  cursor: 0,
  pendingEffects: [] as Array<{ idx: number; fn: () => undefined | (() => void); deps?: unknown[] }>,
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
    useRef: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: { current: initial } };
      return hookState.cells[idx].value;
    },
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN',
    t: (k: string) => k,
    pick: (zh: string) => zh,
  }),
}));

import { AgentProfileEditor } from '@/components/AgentProfileEditor';
import { AgentProfilePromptsSection } from '@/components/AgentProfilePromptsSection';
import { AgentProfileSkillsSection } from '@/components/AgentProfileSkillsSection';
import { AgentEditForm } from '@/features/settings/drawers/AgentEditForm';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderHooked<T>(fn: () => T): T {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const out = fn();
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx]?.cleanup?.();
    const cleanup = eff.fn();
    hookState.cells[eff.idx] = { value: null, deps: eff.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
  }
  return out;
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

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement(node)) return extractText((node.props as { children?: ReactNode }).children);
  return '';
}

const SAMPLE_SKILLS: Skill[] = [
  { name: 'market-research', displayName: '市场调研', description: '竞品与用户访谈分析', source: 'official', enabled: true },
  { name: 'code-review', displayName: '代码审查', description: '安全与性能审查', source: 'official', enabled: true },
  { name: 'doc-structuring', displayName: '文档整理', description: '长文结构化', source: 'official', enabled: true },
  { name: 'business-email', displayName: '商务邮件', description: '对外沟通稿', source: 'official', enabled: true },
  { name: 'decision-memo', displayName: '决策备忘', description: '一页纸结论', source: 'official', enabled: true },
  { name: 'contract-review', displayName: '合同审查', description: '条款风险清单', source: 'official', enabled: true },
  { name: 'private-deploy', displayName: '私有发布', description: '内部发布流程', source: 'private', enabled: true },
];

const OWNER_HOST: Host = {
  id: 'h_owner_6x',
  name: 'Boss Mac',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  usage: {},
  engines: {
    Claude: { logged: true, installed: true, account: '' },
    Codex: { logged: false, installed: false, account: '' },
    Antigravity: { logged: false, installed: false, account: '' },
    'api-deepseek': { logged: true, installed: true, account: '', kind: 'api_openai', displayName: 'DeepSeek V3', enabled: true },
  },
  engineCatalog: [
    { engine: 'claude', loggedIn: true, installed: true, kind: 'builtin_cli' },
    { engine: 'api-deepseek', loggedIn: true, installed: true, kind: 'api_openai', displayName: 'DeepSeek V3', enabled: true },
  ],
};

const ISOLATED_HOST: Host = {
  ...OWNER_HOST,
  id: 'h_iso_6x',
  accessRole: 'member',
  accessMode: 'isolated_tenant',
  tenantId: 'ten_6x_1',
};

describe('Wave 6X AgentProfileEditor slim split & AgentEditForm isolated_tenant guard', () => {
  beforeEach(() => {
    resetHooks();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('enforces summary (120) and instructions (2000) code-point limits in AgentProfileEditor', () => {
    const onChange = vi.fn();
    const initial: AgentProfile = { summary: '短简介', instructions: '规则', strengths: [], examplePrompts: [], boundSkills: [], skillRefs: [] };
    const tree = AgentProfileEditor({ value: initial, onChange, skills: SAMPLE_SKILLS });

    expect(extractText(findByTestId(tree, 'profile-summary-counter'))).toBe(`3/${PROFILE_LIMITS.summaryMaxLength}`);
    expect(extractText(findByTestId(tree, 'profile-instructions-counter'))).toBe(`2/${PROFILE_LIMITS.instructionsMaxChars}`);

    const longSummary = '测'.repeat(PROFILE_LIMITS.summaryMaxLength + 25);
    (findByTestId(tree, 'profile-summary-input')?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: longSummary },
    });
    expect(Array.from((onChange.mock.calls[0][0] as AgentProfile).summary ?? '').length).toBe(PROFILE_LIMITS.summaryMaxLength);

    const longInstr = '规'.repeat(PROFILE_LIMITS.instructionsMaxChars + 50);
    (findByTestId(tree, 'profile-instructions-input')?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: longInstr },
    });
    expect(Array.from((onChange.mock.calls[1][0] as AgentProfile).instructions ?? '').length).toBe(PROFILE_LIMITS.instructionsMaxChars);
  });

  it('handles strength chips deduplication hint and starter prompts add/edit/remove in AgentProfilePromptsSection', () => {
    let strengths = ['竞品对比'];
    let prompts = ['整理今日会议纪要'];

    const renderSection = () =>
      renderHooked(() =>
        AgentProfilePromptsSection({
          strengths,
          examplePrompts: prompts,
          inputBg: 'bg-fill',
          chipBg: 'bg-chip',
          onChangeStrengths: (next) => { strengths = next; },
          onChangeExamplePrompts: (next) => { prompts = next; },
        }),
      );

    let tree = renderSection();
    // Adding duplicate tag via comma shows dup hint and does not duplicate
    (findByTestId(tree, 'profile-strength-input')?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '竞品对比, 用户访谈,' },
    });
    tree = renderSection();
    expect(strengths).toEqual(['竞品对比', '用户访谈']);
    expect(findByTestId(tree, 'profile-strength-dup-hint')).toBeTruthy();

    // Add, edit, and remove starter prompts
    (findByTestId(tree, 'profile-prompt-add-btn')?.props.onClick as () => void)();
    tree = renderSection();
    expect(prompts).toEqual(['整理今日会议纪要', '']);

    (findByTestId(tree, 'profile-prompt-input-1')?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '输出本周增长周报' },
    });
    expect(prompts).toEqual(['整理今日会议纪要', '输出本周增长周报']);

    tree = renderSection();
    (findByTestId(tree, 'profile-prompt-remove-0')?.props.onClick as () => void)();
    expect(prompts).toEqual(['输出本周增长周报']);
  });

  it('supports skill search filtering, missing skill removal, and unified skillRefs/boundSkills binding in AgentProfileSkillsSection', () => {
    let skillRefs: SkillRef[] = [{ id: 'ghost-skill', source: 'private' }];
    let boundSkills = ['ghost-skill', 'market-research'];

    const renderSkills = () =>
      renderHooked(() =>
        AgentProfileSkillsSection({
          skillRefs,
          boundSkills,
          skills: SAMPLE_SKILLS,
          isSimple: false,
          inputBg: 'bg-fill',
          onChangeSkills: (refs, bound) => { skillRefs = refs; boundSkills = bound; },
        }),
      );

    let tree = renderSkills();
    expect(findByTestId(tree, 'profile-missing-skills-banner')).toBeTruthy();

    // Remove missing skill
    (findByTestId(tree, 'profile-missing-skill-remove-ghost-skill')?.props.onClick as () => void)();
    tree = renderSkills();
    expect(boundSkills).toEqual(['market-research']);
    expect(findByTestId(tree, 'profile-missing-skills-banner')).toBeNull();

    // Search (>6 skills shows search input) and toggle private-deploy
    (findByTestId(tree, 'profile-skill-search')?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '私有发布' },
    });
    tree = renderSkills();
    expect(findByTestId(tree, 'profile-skill-item-private-deploy')).toBeTruthy();
    expect(findByTestId(tree, 'profile-skill-item-code-review')).toBeNull();

    (findByTestId(tree, 'profile-skill-item-private-deploy')?.props.onClick as () => void)();
    expect(boundSkills).toEqual(['market-research', 'private-deploy']);
    expect(skillRefs.map((r) => `${r.source}:${r.id}`)).toEqual(['official:market-research', 'private:private-deploy']);
  });

  it('AgentEditForm shows ONLY host proxy API engines for isolated_tenant (never builtin CLIs) and keeps full list for owner', () => {
    const baseProps = {
      agents: [],
      skills: SAMPLE_SKILLS,
      uiMode: 'geek' as const,
      isSimple: false,
      nameInput: '调研员',
      setNameInput: () => {},
      roleInput: '调研分析',
      setRoleInput: () => {},
      engineInput: 'api-deepseek',
      setEngineInput: () => {},
      permInput: 'auto' as const,
      setPermInput: () => {},
      wsInput: '__general__',
      setWsInput: () => {},
      profileDraft: { summary: '', instructions: '', strengths: [], examplePrompts: [], boundSkills: [], skillRefs: [] },
      setProfileDraft: () => {},
      trustedDraft: [],
      setTrustedDraft: () => {},
      partnerSearch: '',
      setPartnerSearch: () => {},
      normalizedDraftTrusted: [],
      hostPartnerCandidates: [],
      realWorkspaces: [],
      currentPerm: 'auto' as const,
      canSetPermission: true,
      canSetWorkspace: true,
      profileEditorAnchorRef: { current: null },
      trustedPartnersAnchorRef: { current: null },
    };

    // 1. Isolated tenant with proxy API -> ONLY api-deepseek shown, zero builtin CLI buttons, no arbitrary path input
    const isoTree = AgentEditForm({ ...baseProps, host: ISOLATED_HOST });
    expect(findByTestId(isoTree, 'agent-edit-engine-api-deepseek')).toBeTruthy();
    expect(findByTestId(isoTree, 'agent-edit-engine-claude')).toBeNull();
    expect(findByTestId(isoTree, 'agent-edit-engine-codex')).toBeNull();
    expect(findByTestId(isoTree, 'agent-edit-engine-antigravity')).toBeNull();
    expect(findByTestId(isoTree, 'agent-edit-ws-path-input')).toBeNull();

    // 2. Isolated tenant with 0 proxy APIs -> friendly notice shown, zero engine buttons
    const isoEmptyHost: Host = { ...ISOLATED_HOST, engineCatalog: [{ engine: 'claude', loggedIn: true, installed: true, kind: 'builtin_cli' }] };
    const isoEmptyTree = AgentEditForm({ ...baseProps, host: isoEmptyHost });
    expect(findByTestId(isoEmptyTree, 'agent-edit-no-api-engine-notice')).toBeTruthy();
    expect(findByTestId(isoEmptyTree, 'agent-edit-engine-list')).toBeNull();

    // 3. Owner host -> shows builtin Claude + custom api-deepseek + workspace path input
    const ownerTree = AgentEditForm({ ...baseProps, host: OWNER_HOST });
    expect(findByTestId(ownerTree, 'agent-edit-engine-claude')).toBeTruthy();
    expect(findByTestId(ownerTree, 'agent-edit-engine-api-deepseek')).toBeTruthy();
    expect(findByTestId(ownerTree, 'agent-edit-ws-path-input')).toBeTruthy();
  });
});
