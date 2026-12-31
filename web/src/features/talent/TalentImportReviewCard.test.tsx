import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ShareableEmployeePayload } from '@/lib/employeeShare';
import { setSsrLocaleOverride } from '@/lib/i18n';
import { TalentImportReviewCard, toggleSkillSelection } from './TalentImportReviewCard';

const SAMPLE_PAYLOAD: ShareableEmployeePayload = {
  v: 1,
  name: '增长分析师',
  role: '增长运营',
  grad: 1,
  summary: '负责漏斗分析与实验设计',
  strengths: ['数据分析', 'A/B 实验'],
  redLines: [],
  examplePrompts: [],
  officialSkills: ['market-research'],
  instructions: '先查真实数据再给结论，严禁臆测。',
  greeting: '你好，把增长数据发我。',
};

describe('TalentImportReviewCard pure helper & SSR rendering', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('toggles official skills immutably without mutating the source list', () => {
    const base = ['market-research'];
    const added = toggleSkillSelection(base, 'copywriting');
    expect(added).toEqual(['market-research', 'copywriting']);
    expect(base).toEqual(['market-research']);

    const removed = toggleSkillSelection(added, 'market-research');
    expect(removed).toEqual(['copywriting']);
  });

  it('renders review card with skipped skill notice, rename warning, and disabled hire button when prereq not ready', () => {
    const html = renderToStaticMarkup(
      <TalentImportReviewCard
        payload={SAMPLE_PAYLOAD}
        skippedCount={2}
        prereqReady={false}
        importName="增长分析师 2"
        importRole="增长运营"
        importGrad={1}
        importSelectedSkills={['market-research']}
        importInstructionsOpen={true}
        importWasRenamed={true}
        importingHire={false}
        onChangeName={() => {}}
        onChangeRole={() => {}}
        onChangeGrad={() => {}}
        onToggleSkill={() => {}}
        onToggleInstructions={() => {}}
        onResetCode={() => {}}
        onConfirmHire={() => {}}
      />,
    );

    expect(html).toContain('data-testid="import-review-card"');
    expect(html).toContain('已自动跳过 2 项非官方能力，仅保留内置安全技能');
    expect(html).toContain('已自动更名为「增长分析师 2」');
    expect(html).toContain('data-testid="import-confirm-hire-btn" disabled=""');
    expect(html).toContain('先查真实数据再给结论，严禁臆测。');
    expect(html).toContain('收起');
  });
});
