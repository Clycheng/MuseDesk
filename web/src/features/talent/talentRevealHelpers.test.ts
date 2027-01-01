import { describe, expect, it } from 'vitest';
import {
  canConfirmRevealHire,
  computeRevealElapsedSec,
  countUnicodeChars,
  isRevealDegraded,
  isWithinUnicodeLimit,
  resolveRevealOfficialSkillIds,
} from './talentRevealHelpers';

describe('talentRevealHelpers', () => {
  it('computes reveal elapsed seconds prioritizing session.elapsedMs and clamping to >= 1', () => {
    expect(computeRevealElapsedSec(6400, 20)).toBe(6);
    expect(computeRevealElapsedSec(200, 20)).toBe(1);
    expect(computeRevealElapsedSec(0, 9)).toBe(9);
    expect(computeRevealElapsedSec(0, 0)).toBe(1);
  });

  it('counts Unicode code points accurately for CJK, ASCII, and surrogate-pair emoji', () => {
    expect(countUnicodeChars('AI助手🚀')).toBe(5);
    expect(isWithinUnicodeLimit('AI助手🚀', 5)).toBe(true);
    expect(isWithinUnicodeLimit('AI助手🚀', 4)).toBe(false);
  });

  it('resolves official skills fallback, degraded flag, and hire confirmation guard', () => {
    expect(resolveRevealOfficialSkillIds([{ name: 'audit' }, { name: 'docs' }], ['fallback'])).toEqual(['audit', 'docs']);
    expect(resolveRevealOfficialSkillIds([], ['fallback'])).toEqual(['fallback']);

    expect(isRevealDegraded(false, false)).toBe(false);
    expect(isRevealDegraded(true, false)).toBe(true);
    expect(isRevealDegraded(false, true)).toBe(true);

    expect(canConfirmRevealHire('revealed', '林知夏')).toBe(true);
    expect(canConfirmRevealHire('revealed', '   ')).toBe(false);
    expect(canConfirmRevealHire('confirming', '林知夏')).toBe(false);
  });
});
