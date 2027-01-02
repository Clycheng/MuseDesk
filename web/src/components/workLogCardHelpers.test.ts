import { describe, expect, it } from 'vitest';
import { resolveWorkLogHeaderState, shouldAutoCollapseWorkLog } from './workLogCardHelpers';

const pickZh = (zh: string, _en: string) => zh;
const pickEn = (_zh: string, en: string) => en;

describe('workLogCardHelpers (pure Node)', () => {
  it('auto-collapses finished or interrupted turns even without final text unless user manually toggled', () => {
    expect(shouldAutoCollapseWorkLog({ isSimple: false, userToggled: false, hasRunning: true, hasFinalText: false })).toBe('expand');
    expect(shouldAutoCollapseWorkLog({ isSimple: false, userToggled: false, hasRunning: false, hasFinalText: false })).toBe('collapse');
    expect(shouldAutoCollapseWorkLog({ isSimple: false, userToggled: false, hasRunning: false, hasFinalText: true })).toBe('collapse');
    expect(shouldAutoCollapseWorkLog({ isSimple: false, userToggled: true, hasRunning: false, hasFinalText: false })).toBe('keep');
    expect(shouldAutoCollapseWorkLog({ isSimple: true, userToggled: false, hasRunning: true, hasFinalText: false })).toBe('keep');
  });

  it('renders interrupted and no-text states cleanly without false green Completed headers', () => {
    expect(
      resolveWorkLogHeaderState({ entriesCount: 1, failedCount: 0, hasRunning: false, hasFinalText: false, interrupted: true, pick: pickZh }),
    ).toEqual({ tone: 'interrupted', headerText: '已中断 · 已执行 1 步' });

    expect(
      resolveWorkLogHeaderState({ entriesCount: 2, failedCount: 1, hasRunning: false, hasFinalText: false, interrupted: true, pick: pickEn }),
    ).toEqual({ tone: 'interrupted', headerText: 'Interrupted · 2 steps' });

    expect(
      resolveWorkLogHeaderState({ entriesCount: 1, failedCount: 0, hasRunning: false, hasFinalText: false, interrupted: false, pick: pickZh }),
    ).toEqual({ tone: 'neutral', headerText: '已执行 1 步' });

    expect(
      resolveWorkLogHeaderState({ entriesCount: 2, failedCount: 0, hasRunning: false, hasFinalText: true, interrupted: false, pick: pickZh }),
    ).toEqual({ tone: 'done', headerText: '已完成 2 个步骤' });

    expect(
      resolveWorkLogHeaderState({ entriesCount: 0, failedCount: 0, hasRunning: false, hasFinalText: false, interrupted: false, pick: pickEn }),
    ).toEqual({ tone: 'neutral', headerText: 'Thought' });
  });
});
