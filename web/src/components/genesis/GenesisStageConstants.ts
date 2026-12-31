import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import { classifyGenesisError, type GenesisErrorCategory } from './genesisStageHelpers';

export type GenesisSlotState = 'pending' | 'active' | 'done';

export interface GenesisTrackItem {
  key: string;
  label: string;
  done: boolean;
}

export const KEYWORD_ORIGINS_DESKTOP: ReadonlyArray<{
  x: string;
  y: string;
  left: string;
  top: string;
  delay: string;
}> = [
  { x: '-110px', y: '-36px', left: '12%', top: '18%', delay: '0s' },
  { x: '112px', y: '-34px', left: '70%', top: '16%', delay: '0.65s' },
  { x: '-128px', y: '18px', left: '8%', top: '52%', delay: '1.3s' },
  { x: '124px', y: '20px', left: '74%', top: '54%', delay: '1.95s' },
  { x: '-30px', y: '-64px', left: '42%', top: '8%', delay: '2.55s' },
];

export const KEYWORD_ORIGINS_MOBILE: ReadonlyArray<{
  x: string;
  y: string;
  left: string;
  top: string;
  delay: string;
}> = [
  { x: '-74px', y: '-26px', left: '6%', top: '14%', delay: '0s' },
  { x: '76px', y: '-24px', left: '64%', top: '14%', delay: '0.9s' },
  { x: '-68px', y: '24px', left: '8%', top: '62%', delay: '1.8s' },
];

export const BEZEL_TICKS = Array.from({ length: 60 }, (_, idx) => {
  const angleDeg = idx * 6 - 90;
  const rad = (angleDeg * Math.PI) / 180;
  const isMajor = idx % 5 === 0;
  const rInner = isMajor ? 79 : 82;
  const rOuter = 88;
  return {
    idx,
    isMajor,
    x1: 100 + Math.cos(rad) * rInner,
    y1: 100 + Math.sin(rad) * rInner,
    x2: 100 + Math.cos(rad) * rOuter,
    y2: 100 + Math.sin(rad) * rOuter,
  };
});

export interface DerivedGenesisStageState {
  isSpec: boolean;
  act: string;
  isError: boolean;
  errorCategory: GenesisErrorCategory | null;
  slot1Done: boolean;
  slot2Done: boolean;
  slot3Done: boolean;
  slot1State: GenesisSlotState;
  slot2State: GenesisSlotState;
  slot3State: GenesisSlotState;
  activeTrackKey: string;
  phase: string;
  tracks: GenesisTrackItem[];
  stageHeadline: string;
}

export function deriveGenesisStageState(
  session: GenesisSessionView | undefined,
  dismissedInProgressGid: string,
  convergingStep: 0 | 1 | 2 | 3 | 4,
  pick: (zh: string, en: string) => string,
): DerivedGenesisStageState {
  const isSpec = session?.mode === 'specialize';
  const act = session?.act || (isSpec ? 'act2_skills' : 'act1_identity');
  const isError = Boolean(
    session &&
      (session.status === 'error' ||
        (session.errorCode === 'genesis_in_progress' && dismissedInProgressGid !== session.genesisId)),
  );
  const errorCategory = isError ? classifyGenesisError(session?.errorCode) : null;

  const slot1Done = Boolean(isSpec || session?.act1Done || session?.identity || convergingStep >= 1);
  const slot2Done = Boolean(
    session?.act2Done ||
      session?.customSkill ||
      (session?.matchedOfficialSkillIds && session.matchedOfficialSkillIds.length > 0) ||
      convergingStep >= 2,
  );
  const slot3Done = Boolean(session?.act3Done || session?.rehearsal || convergingStep >= 3);

  const slot1State: GenesisSlotState = slot1Done ? 'done' : 'active';
  const slot2State: GenesisSlotState = slot2Done ? 'done' : slot1Done || act === 'act2_skills' ? 'active' : 'pending';
  const slot3State: GenesisSlotState = slot3Done ? 'done' : slot2Done || act === 'act3_rehearsal' ? 'active' : 'pending';

  const activeTrackKey =
    convergingStep >= 4
      ? 'act4_ready'
      : convergingStep === 3
        ? 'act3_rehearsal'
        : convergingStep === 2
          ? 'act2_skills'
          : act;
  const phase = isError
    ? 'error'
    : convergingStep >= 4
      ? 'act4_ready'
      : session?.status === 'uploading'
        ? 'uploading'
        : activeTrackKey;

  const tracks: GenesisTrackItem[] = isSpec
    ? [
        { key: 'act1_identity', label: pick('继承精选基因', 'Base Profile'), done: true },
        { key: 'act2_skills', label: pick('吸收业务与锻造技能', 'Custom Training'), done: slot2Done },
        { key: 'act4_ready', label: pick('定妆上岗', 'Ready'), done: convergingStep >= 4 },
      ]
    : [
        { key: 'act1_identity', label: pick('凝聚身份', 'Identity'), done: slot1Done },
        { key: 'act2_skills', label: pick('锻造技能', 'Skills'), done: slot2Done },
        { key: 'act3_rehearsal', label: pick('实战演练', 'Rehearsal'), done: slot3Done },
        { key: 'act4_ready', label: pick('定妆上岗', 'Ready'), done: convergingStep >= 4 },
      ];

  const stageHeadline = isSpec
    ? pick('吸收业务规则 · 锻造专属技能', 'Absorbing Your Rules · Crafting Custom Skill')
    : activeTrackKey === 'act1_identity'
      ? pick('凝聚身份与工作红线', 'Distilling Identity & Core Rules')
      : activeTrackKey === 'act2_skills'
        ? pick('研读资料与锻造技能', 'Studying Files & Forging Skills')
        : pick('闭门实战演练与补强', 'Pre-Hire Rehearsal & Tightening');

  return {
    isSpec,
    act,
    isError,
    errorCategory,
    slot1Done,
    slot2Done,
    slot3Done,
    slot1State,
    slot2State,
    slot3State,
    activeTrackKey,
    phase,
    tracks,
    stageHeadline,
  };
}

export function resolveNarrativePool(
  isSpec: boolean,
  activeTrackKey: string,
  pick: (zh: string, en: string) => string,
): string[] {
  if (activeTrackKey === 'act1_identity') {
    return [
      pick('正在提炼岗位定位与核心判断标准…', 'Shaping role focus and decision standards…'),
      pick('正在确立 3 条不可逾越的工作红线…', 'Locking in 3 core working rules…'),
    ];
  }
  if (activeTrackKey === 'act2_skills' || isSpec) {
    return [
      pick('正在梳理本地资料要点并匹配官方专业技能…', 'Reviewing local files and matching official skills…'),
      pick('正在编写归属该员工的专属纯文本技能…', 'Writing an exclusive text-only skill…'),
    ];
  }
  return [
    pick('正在模拟典型业务场景检验盲区…', 'Testing edge cases in a pre-hire rehearsal…'),
    pick('正在补强遗漏细节，准备定妆揭幕…', 'Reinforcing rules for final reveal…'),
  ];
}
