import { FolderGit2, Search } from 'lucide-react';
import { AppleSelect } from '@/components/AppleSelect';
import {
  ARCHIVE_ENGINE_TABS,
  type ArchiveEngineFilter,
  type ArchiveWorkspaceOption,
} from './archiveModalLogic';

export interface ArchiveModalToolbarProps {
  query: string;
  onQueryChange: (query: string) => void;
  wsFilter: string;
  onWsFilterChange: (workspaceId: string) => void;
  workspaceOptions: ArchiveWorkspaceOption[];
  engFilter: ArchiveEngineFilter;
  onEngFilterChange: (engine: ArchiveEngineFilter) => void;
}

export function ArchiveModalToolbar({
  query,
  onQueryChange,
  wsFilter,
  onWsFilterChange,
  workspaceOptions,
  engFilter,
  onEngFilterChange,
}: ArchiveModalToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sep)] bg-[var(--fill-2)]/60 px-5 py-2.5">
      <div className="relative min-w-[200px] flex-1">
        <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="搜索历史标题、对话内容、分支或项目路径…"
          className="h-8.5 w-full rounded-xl bg-[var(--surface-solid)] pr-3 pl-8.5 text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
        />
      </div>

      <AppleSelect
        value={wsFilter}
        onChange={onWsFilterChange}
        ariaLabel="筛选项目"
        variant="surface"
        icon={<FolderGit2 size={13} />}
        className="w-[188px] shrink-0"
        options={workspaceOptions}
      />

      <div className="flex rounded-xl bg-[var(--fill)] p-0.5 text-xs font-semibold">
        {ARCHIVE_ENGINE_TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onEngFilterChange(key)}
            className={`rounded-lg px-2.5 py-1 transition ${
              engFilter === key ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
