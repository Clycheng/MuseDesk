import { AlertCircle, Brain, Check, Loader2, Terminal } from 'lucide-react';
import type { WorkLogEntry } from '@musedesk/core';

export type PickFn = (zh: string, en: string) => string;

export function summarizeStep(entry: WorkLogEntry): { label: string; detail: string } {
  const raw = (entry.summary || entry.name || '').trim();
  const singleLine = raw.replace(/\s+/g, ' ');
  if (!singleLine) return { label: '执行操作', detail: '' };
  if (singleLine.length <= 64) return { label: singleLine, detail: '' };
  return { label: `${singleLine.slice(0, 62)}…`, detail: raw };
}

export interface GeekWorkLogStepsListProps {
  entries: WorkLogEntry[];
  cleanThought: string;
  hasRunning?: boolean;
  expandedStepIds: Record<string, boolean>;
  pick: PickFn;
  onToggleStep: (id: string) => void;
}

export function GeekWorkLogStepsList({
  entries,
  cleanThought,
  hasRunning = false,
  expandedStepIds,
  pick,
  onToggleStep,
}: GeekWorkLogStepsListProps) {
  return (
    <div className="max-h-64 space-y-1.5 overflow-y-auto px-3 py-2.5">
      {cleanThought && (
        <div className="rounded-xl bg-[var(--surface-solid)]/80 px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--ink-2)] ring-1 ring-black/4 dark:ring-white/6">
          <div className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
            <Brain size={11} />
            {hasRunning ? pick('实时思考', 'Live Thinking') : pick('思考过程', 'Thought')}
          </div>
          <div className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words">{cleanThought}</div>
        </div>
      )}
      {entries.map((entry, idx) => {
        const { label, detail } = summarizeStep(entry);
        const isStepOpen = Boolean(expandedStepIds[entry.id]);
        return (
          <div key={`${entry.id}-${idx}`} className="flex items-start gap-2 rounded-xl px-1.5 py-1 text-xs transition hover:bg-[var(--surface-solid)]/60">
            <span className="mt-0.5 shrink-0">
              {entry.status === 'running' ? (
                <Loader2 size={12} className="animate-spin text-[var(--accent)]" />
              ) : entry.status === 'failed' ? (
                <AlertCircle size={12} className="text-red-500" />
              ) : (
                <Check size={12} strokeWidth={2.8} className="text-[#34c759]" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <Terminal size={11} className="shrink-0 text-[var(--ink-3)]" />
                <span className={`min-w-0 flex-1 break-all font-mono text-[11.5px] leading-snug ${entry.status === 'running' ? 'font-medium text-[var(--ink)]' : 'text-[var(--ink-2)]'}`}>
                  {isStepOpen && detail ? detail : label}
                </span>
                {detail && (
                  <button
                    type="button"
                    onClick={() => onToggleStep(entry.id)}
                    className="shrink-0 rounded-md bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                  >
                    {isStepOpen ? pick('收起', 'Hide') : pick('详情', 'Details')}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
