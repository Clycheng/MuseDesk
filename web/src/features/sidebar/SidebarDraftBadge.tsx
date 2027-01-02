export interface SidebarDraftBadgeProps {
  active: boolean;
  draft: string;
  pick: (zh: string, en: string) => string;
}

export function SidebarDraftBadge({ active, draft, pick }: SidebarDraftBadgeProps) {
  if (active || !draft.trim()) return null;
  return (
    <span
      data-testid="sidebar-draft-badge"
      className="shrink-0 font-semibold text-amber-600 dark:text-amber-400"
    >
      {pick('[草稿]', '[Draft]')}
    </span>
  );
}
