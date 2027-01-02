import type { Agent, ChatMessage, EngineKey } from '@/types/musedesk';
import type { DemoDiffData } from '../demoScenarioData';
import { buildZhCoreScenarios } from './demoScenariosCore';
import { buildZhOpsScenarios } from './demoScenariosOps';
import { buildEnCoreScenarios } from './demoScenariosEn';
import { buildEnOpsScenarios } from './demoScenariosEnOps';
import type { DemoPrototypeVariant, DemoQuickBranch, DemoScenarioConfig, DemoScenarioId } from './demoTypes';

export const DEFAULT_DEMO_SCENARIO: DemoScenarioId = 'fullstack';

export const DEMO_SCENARIO_ORDER: readonly DemoScenarioId[] = [
  'fullstack',
  'prototype',
  'model_relay',
  'night_ops',
  'research_desk',
  'space_isolation',
];

export function getDemoScenarioConfig(id: DemoScenarioId, isZh: boolean): DemoScenarioConfig {
  if (!isZh) {
    const core = buildEnCoreScenarios();
    if (id === 'fullstack' || id === 'prototype' || id === 'model_relay') return core[id];
    const ops = buildEnOpsScenarios();
    return ops[id] ?? core.fullstack;
  }
  const core = buildZhCoreScenarios();
  if (id === 'fullstack' || id === 'prototype' || id === 'model_relay') return core[id];
  const ops = buildZhOpsScenarios();
  return ops[id] ?? core.fullstack;
}

export function listDemoScenarios(isZh: boolean): DemoScenarioConfig[] {
  return DEMO_SCENARIO_ORDER.map((id) => getDemoScenarioConfig(id, isZh));
}

export function buildPlaybackVisibleMessages(messages: ChatMessage[], revealedCount: number | null): ChatMessage[] {
  if (revealedCount === null || revealedCount >= messages.length) return messages;
  return messages.slice(0, Math.max(1, revealedCount));
}

export function buildScenarioFreeReplies(
  config: DemoScenarioConfig,
  userPrompt: string,
  responderLeadId: string,
  now = Date.now(),
): ChatMessage[] {
  const lead = config.agents.find((a) => a.id === responderLeadId) ?? config.agents[0];
  const reviewer = config.agents.find((a) => a.id !== lead.id) ?? lead;
  const out: ChatMessage[] = [
    {
      id: `demo_lead_${now}`,
      from: lead.id,
      steps: config.freeReplyLeadSteps,
      text: config.buildFreeReplyLead(userPrompt),
    },
  ];
  if (reviewer.id !== lead.id) {
    out.push({
      id: `demo_rev_${now + 1}`,
      from: reviewer.id,
      steps: config.freeReplyReviewerSteps,
      text: config.buildFreeReplyReviewer(userPrompt),
    });
  }
  return out;
}

export interface DemoBranchEffectState {
  agents: Agent[];
  diff: DemoDiffData;
  prototypeVariant: DemoPrototypeVariant;
  activeSpaceId: 'company' | 'personal';
}

export function applyQuickBranchEffect(
  state: DemoBranchEffectState,
  branch: DemoQuickBranch,
): DemoBranchEffectState {
  const eff = branch.effect;
  if (!eff) return state;
  let nextAgents = state.agents;
  let nextDiff = state.diff;
  let nextProto = state.prototypeVariant;
  let nextSpace = state.activeSpaceId;

  if (eff.swapEngineTo) {
    const target: EngineKey = eff.swapEngineTo;
    nextAgents = state.agents.map((a) => ({ ...a, engine: target }));
  }
  if (eff.prototypeVariant) {
    nextProto = eff.prototypeVariant;
  }
  if (eff.spaceId) {
    nextSpace = eff.spaceId;
  }
  if (eff.addDiffFile || eff.extraDiffSnippet) {
    const exists = Boolean(eff.addDiffFile && state.diff.changedFiles.includes(eff.addDiffFile));
    nextDiff = {
      ...state.diff,
      changedFiles: eff.addDiffFile && !exists ? [...state.diff.changedFiles, eff.addDiffFile] : state.diff.changedFiles,
      diffText: eff.extraDiffSnippet && !state.diff.diffText.includes(eff.extraDiffSnippet)
        ? `${state.diff.diffText}${eff.extraDiffSnippet}`
        : state.diff.diffText,
    };
  }
  return {
    agents: nextAgents,
    diff: nextDiff,
    prototypeVariant: nextProto,
    activeSpaceId: nextSpace,
  };
}
