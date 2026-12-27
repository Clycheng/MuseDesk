import { AlertCircle, CheckCircle2, ChevronRight, Sparkles } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';

export interface GenesisFloatingPillProps {
  session?: GenesisSessionView;
  placement: 'header' | 'mobile-bar';
  onOpen: () => void;
}

function resolveStepIndex(act: GenesisSessionView['act']): number {
  if (act === 'act1_identity') return 1;
  if (act === 'act2_skills') return 2;
  if (act === 'act3_rehearsal') return 3;
  return 3;
}

export function GenesisFloatingPill({ session, placement, onOpen }: GenesisFloatingPillProps) {
  const { pick } = useT();
  if (!session || !session.minimized) return null;

  const pillStatus: 'running' | 'ready' | 'error' =
    session.status === 'ready' || session.status === 'confirming'
      ? 'ready'
      : session.status === 'error'
        ? 'error'
        : 'running';

  const step = resolveStepIndex(session.act);
  const label =
    pillStatus === 'ready'
      ? pick('新员工定妆完成 · 点击确认上岗', 'New employee ready · Click to confirm')
      : pillStatus === 'error'
        ? pick('创生未完成 · 点击查看', 'Creation incomplete · View details')
        : session.mode === 'specialize' && session.basePresetName
          ? pick(`正在特训 ${session.basePresetName}…`, `Training ${session.basePresetName}…`)
          : pick(`正在创生 AI 员工 · 第 ${step}/3 幕`, `Creating AI employee · Step ${step}/3`);

  const toneClass =
    pillStatus === 'ready'
      ? 'bg-emerald-500/14 text-[#065f46] ring-1 ring-emerald-500/30 hover:bg-emerald-500/20 dark:bg-emerald-500/18 dark:text-[#6ee7b7]'
      : pillStatus === 'error'
        ? 'bg-amber-500/14 text-[#92400e] ring-1 ring-amber-500/30 hover:bg-amber-500/20 dark:bg-amber-500/18 dark:text-[#fcd34d]'
        : 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/20 hover:brightness-95 dark:text-[#60a5fa]';

  if (placement === 'mobile-bar') {
    return (
      <button
        type="button"
        data-testid="genesis-bg-pill"
        data-genesis-status={pillStatus}
        onClick={onOpen}
        className={`flex h-9 w-full shrink-0 items-center justify-between gap-2 border-b border-[var(--sep)] px-3 text-left text-xs font-semibold transition sm:hidden ${toneClass}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {pillStatus === 'ready' ? (
            <CheckCircle2 size={14} className="shrink-0" />
          ) : pillStatus === 'error' ? (
            <AlertCircle size={14} className="shrink-0" />
          ) : (
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-current" />
          )}
          <span className="truncate">{label}</span>
        </span>
        <ChevronRight size={14} className="shrink-0 opacity-75" />
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="genesis-bg-pill"
      data-genesis-status={pillStatus}
      onClick={onOpen}
      className={`hidden h-8 max-w-[260px] shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition sm:inline-flex ${toneClass}`}
    >
      {pillStatus === 'ready' ? (
        <CheckCircle2 size={13} className="shrink-0" />
      ) : pillStatus === 'error' ? (
        <AlertCircle size={13} className="shrink-0" />
      ) : (
        <Sparkles size={13} className="shrink-0 animate-pulse" />
      )}
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}
