import { SHOWCASE_SCENARIOS, type ShowcaseMessage, type ShowcaseScenario, type ShowcaseTabId } from './showcaseData';

export const SHOWCASE_TAB_ORDER: readonly ShowcaseTabId[] = ['business', 'engineering'] as const;
export const SHOWCASE_COPY_RESET_MS = 1800;
export const SHOWCASE_SPACE_NOTICE_MS = 2600;

export const SHOWCASE_ACCENT_STYLES: Record<NonNullable<ShowcaseMessage['accent']>, string> = {
  amber: 'text-amber-600 dark:text-amber-400',
  sky: 'text-sky-600 dark:text-sky-400',
  violet: 'text-violet-600 dark:text-violet-400',
  emerald: 'text-emerald-600 dark:text-emerald-400',
};

export const INITIAL_APPROVED_MAP: Record<ShowcaseTabId, boolean> = {
  business: false,
  engineering: false,
};

export function getShowcaseAccentClass(accent?: ShowcaseMessage['accent']): string {
  if (!accent) return 'text-[var(--ink)]';
  return SHOWCASE_ACCENT_STYLES[accent] ?? 'text-[var(--ink)]';
}

export function approveShowcaseTab(
  map: Record<ShowcaseTabId, boolean>,
  tab: ShowcaseTabId,
): Record<ShowcaseTabId, boolean> {
  return { ...map, [tab]: true };
}

export function resetShowcaseTab(
  map: Record<ShowcaseTabId, boolean>,
  tab: ShowcaseTabId,
): Record<ShowcaseTabId, boolean> {
  return { ...map, [tab]: false };
}

export function resolveShowcaseCopyLabel(copiedId: ShowcaseTabId | null, activeTab: ShowcaseTabId): string {
  return copiedId === activeTab ? '已复制' : '一键复制';
}

export function getActiveShowcaseView(
  activeTab: ShowcaseTabId,
  approvedMap: Record<ShowcaseTabId, boolean>,
): { scenario: ShowcaseScenario; isApproved: boolean } {
  return {
    scenario: SHOWCASE_SCENARIOS[activeTab],
    isApproved: Boolean(approvedMap[activeTab]),
  };
}
