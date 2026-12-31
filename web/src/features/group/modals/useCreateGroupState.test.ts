import type { IntentWorkflowDraft } from '@musedesk/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, Host } from '@/types/musedesk';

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
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({ locale: 'zh-CN', t: (k: string) => k, pick: (zh: string) => zh }),
}));

import { hostWS } from '@/lib/ws';
import {
  MAX_CUSTOM_WORKFLOW_STEPS,
  useCreateGroupState,
  type CreateGroupModalProps,
} from './useCreateGroupState';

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

function makeAgent(rawId: string, name: string): Agent {
  return { id: `h1:${rawId}`, rawId, hostId: 'h1', name, role: '工程师', engine: 'Claude', status: 'idle', grad: 0, workspace: '/repo' };
}

const AGENTS = Array.from({ length: 6 }, (_, i) => makeAgent(`a${i}`, `员工${i}`));

const ISOLATED_NO_API_HOST: Host = {
  id: 'h_iso', name: 'Team Mac', kind: 'mac', os: 'macOS', arch: 'arm64', status: 'online',
  accessRole: 'member', accessMode: 'isolated_tenant', tenantId: 'ten_1', engines: {}, engineCatalog: [], usage: {},
};

beforeEach(() => resetHooks());
afterEach(() => { resetHooks(); vi.restoreAllMocks(); });

describe('Wave 8G: useCreateGroupState pure-Node regression (useState/useEffect only)', () => {
  it('blocks free mode submit with < 2 members and submits with >= 2 members', () => {
    const onCreate = vi.fn(() => true);
    const onClose = vi.fn();
    const baseProps: CreateGroupModalProps = { open: true, onClose, agents: AGENTS, onCreate };

    let st = renderHooked(() => useCreateGroupState(baseProps));
    st.toggleFreeMember('a0');
    st = renderHooked(() => useCreateGroupState(baseProps));
    st.handleSubmitFree();
    st = renderHooked(() => useCreateGroupState(baseProps));
    expect(st.err).toContain('至少选 2');
    expect(onCreate).not.toHaveBeenCalled();

    st.toggleFreeMember('a1');
    st.setName('核心群');
    st = renderHooked(() => useCreateGroupState(baseProps));
    st.handleSubmitFree();
    expect(onCreate).toHaveBeenCalledWith('核心群', ['a0', 'a1'], 'a0');
  });

  it('enforces 5-step custom cap and tracks reviewStepIdx across moveCustomStep', () => {
    const props: CreateGroupModalProps = { open: true, onClose: vi.fn(), agents: AGENTS, onCreate: vi.fn() };
    let st = renderHooked(() => useCreateGroupState(props));
    for (const a of AGENTS) {
      st.toggleCustomWorkflowMember(a.rawId);
      st = renderHooked(() => useCreateGroupState(props));
    }
    expect(st.customSteps).toHaveLength(MAX_CUSTOM_WORKFLOW_STEPS);

    st.setReviewStepIdx(2);
    st = renderHooked(() => useCreateGroupState(props));
    st.moveCustomStep(2, -1);
    st = renderHooked(() => useCreateGroupState(props));
    expect(st.reviewStepIdx).toBe(1);
    expect(st.customSteps[1].agentRawId).toBe('a2');
  });

  it('applies intent draft by switching to automated + custom mode with matched steps', () => {
    const props: CreateGroupModalProps = { open: true, onClose: vi.fn(), agents: AGENTS, onCreate: vi.fn() };
    let st = renderHooked(() => useCreateGroupState(props));
    const draft: IntentWorkflowDraft = {
      scenarioId: 'market-pain-research',
      scenarioLabel: '市场调研',
      intent: '做竞品调研',
      groupName: '竞品调研组',
      description: '输出竞品报告',
      workflowMode: 'workflow',
      steps: [
        { stepId: 's1', title: '调研', role: '研究员', prompt: '调研竞品', recommendedSkillIds: [], matchedAgentId: 'a0', matchedAgentName: '员工0', isReviewStep: false },
        { stepId: 's2', title: '复核', role: '审查', prompt: '审核报告', recommendedSkillIds: [], matchedAgentId: 'a1', matchedAgentName: '员工1', isReviewStep: true },
      ],
      matchedAgentIds: ['a0', 'a1'],
      unmatchedRoles: [],
      leadAgentId: 'a0',
      recommendedSkillIds: [],
    };
    st.handleApplyIntentDraft(draft);
    st = renderHooked(() => useCreateGroupState(props));

    expect(st.groupMode).toBe('automated');
    expect(st.sourceTab).toBe('custom');
    expect(st.name).toBe('竞品调研组');
    expect(st.picked).toEqual(['a0', 'a1']);
    expect(st.customSteps).toHaveLength(2);
    expect(st.reviewStepIdx).toBe(1);
  });

  it('blocks template auto-hire and requests engines.list when isolated_tenant has no proxy APIs', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const props: CreateGroupModalProps = {
      open: true, onClose: vi.fn(), agents: [], host: ISOLATED_NO_API_HOST, uiMode: 'simple', onCreate: vi.fn(),
    };
    const st = renderHooked(() => useCreateGroupState(props));

    expect(st.isIsolatedTenant).toBe(true);
    expect(st.missingAutoHireBlocked).toBe(true);
    expect(st.canCreateAutomated).toBe(false);
    expect(sendSpy).toHaveBeenCalledWith('engines.list', '', '', {});
  });
});
