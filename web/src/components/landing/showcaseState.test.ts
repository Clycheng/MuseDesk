import { describe, expect, it } from 'vitest';
import {
  approveShowcaseTab,
  getActiveShowcaseView,
  getShowcaseAccentClass,
  INITIAL_APPROVED_MAP,
  resetShowcaseTab,
  resolveShowcaseCopyLabel,
  SHOWCASE_ACCENT_STYLES,
  SHOWCASE_COPY_RESET_MS,
  SHOWCASE_SPACE_NOTICE_MS,
  SHOWCASE_TAB_ORDER,
} from './showcaseState';
import type { ShowcaseMessage } from './showcaseData';

describe('showcaseState', () => {
  it('defines tab order, default approval map, and timer constants', () => {
    expect(SHOWCASE_TAB_ORDER).toEqual(['business', 'engineering']);
    expect(INITIAL_APPROVED_MAP).toEqual({ business: false, engineering: false });
    expect(SHOWCASE_COPY_RESET_MS).toBe(1800);
    expect(SHOWCASE_SPACE_NOTICE_MS).toBe(2600);
  });

  it('approves and resets business and engineering tabs independently without mutating input', () => {
    const step1 = approveShowcaseTab(INITIAL_APPROVED_MAP, 'business');
    expect(INITIAL_APPROVED_MAP).toEqual({ business: false, engineering: false });
    expect(step1).toEqual({ business: true, engineering: false });

    const step2 = approveShowcaseTab(step1, 'engineering');
    expect(step2).toEqual({ business: true, engineering: true });

    const step3 = resetShowcaseTab(step2, 'business');
    expect(step3).toEqual({ business: false, engineering: true });
    expect(step2).toEqual({ business: true, engineering: true });
  });

  it('resolves active scenario view matching tab approval state', () => {
    const approvedEng = approveShowcaseTab(INITIAL_APPROVED_MAP, 'engineering');
    const bizView = getActiveShowcaseView('business', approvedEng);
    expect(bizView.scenario.id).toBe('business');
    expect(bizView.isApproved).toBe(false);

    const engView = getActiveShowcaseView('engineering', approvedEng);
    expect(engView.scenario.id).toBe('engineering');
    expect(engView.isApproved).toBe(true);
  });

  it('maps all four accent tokens and falls back cleanly for missing or unknown accents', () => {
    expect(getShowcaseAccentClass('amber')).toBe(SHOWCASE_ACCENT_STYLES.amber);
    expect(getShowcaseAccentClass('sky')).toBe(SHOWCASE_ACCENT_STYLES.sky);
    expect(getShowcaseAccentClass('violet')).toBe(SHOWCASE_ACCENT_STYLES.violet);
    expect(getShowcaseAccentClass('emerald')).toBe(SHOWCASE_ACCENT_STYLES.emerald);
    expect(getShowcaseAccentClass(undefined)).toBe('text-[var(--ink)]');
    expect(getShowcaseAccentClass('unknown' as ShowcaseMessage['accent'])).toBe('text-[var(--ink)]');
  });

  it('resolves copy button label strictly for the active tab', () => {
    expect(resolveShowcaseCopyLabel(null, 'business')).toBe('一键复制');
    expect(resolveShowcaseCopyLabel('business', 'business')).toBe('已复制');
    expect(resolveShowcaseCopyLabel('business', 'engineering')).toBe('一键复制');
    expect(resolveShowcaseCopyLabel('engineering', 'engineering')).toBe('已复制');
  });
});
