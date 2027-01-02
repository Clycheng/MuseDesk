import type { RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import type { EngineFormDraft } from '@/features/engines/engineFormHelpers';
import { type EngineFormPickFn, formatAdvancedSectionSummary, resolveSlugValidationMessage } from '@/features/engines/apiEngineFormLogic';
import type { PublicCustomEngineConfig } from '@/types/musedesk';

export interface ApiEngineAdvancedFieldsProps {
  draft: EngineFormDraft;
  editingEngine: PublicCustomEngineConfig | null;
  slugTrimmed: string;
  slugValid: boolean;
  slugConflict: boolean;
  advancedOpen: boolean;
  advancedSectionRef: RefObject<HTMLDivElement | null>;
  pick: EngineFormPickFn;
  onUpdateDraft: (patch: Partial<EngineFormDraft>) => void;
  onToggleAdvanced: () => void;
}

export function ApiEngineAdvancedFields({
  draft, editingEngine, slugTrimmed, slugValid, slugConflict,
  advancedOpen, advancedSectionRef, pick, onUpdateDraft, onToggleAdvanced,
}: ApiEngineAdvancedFieldsProps) {
  const slugError = !editingEngine ? resolveSlugValidationMessage(slugValid, slugConflict, pick) : null;

  return (
    <>
      <div className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/55 px-3.5 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-[var(--ink)]">{pick('本机工作区工具 (Tool Calling)', 'Local Workspace Tools (Tool Calling)')}</div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-2)]">
            {pick(
              '允许模型在当前工作区安全范围内读写文件、按需加载 Skill、检索记忆与受审批运行命令。若目标模型不支持工具调用，运行时会自动回退纯对话。',
              'Lets the model read/edit workspace files, load skills on demand, search memory, and run approved commands within safety guards. Models without tool support automatically fall back to plain chat.',
            )}
          </p>
        </div>
        <button
          type="button" role="switch" data-testid="engine-enable-tools-switch" aria-checked={draft.enableTools}
          aria-label={pick('本机工作区工具 (Tool Calling)', 'Local Workspace Tools (Tool Calling)')}
          onClick={() => onUpdateDraft({ enableTools: !draft.enableTools })}
          className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition ${
            draft.enableTools ? 'bg-emerald-500/14 text-[#065f46] dark:bg-emerald-500/20 dark:text-[#6ee7b7]' : 'bg-[var(--fill)] text-[var(--ink-2)]'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${draft.enableTools ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
          <span>{draft.enableTools ? pick('开启', 'On') : pick('关闭', 'Off')}</span>
        </button>
      </div>

      <div ref={advancedSectionRef} className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/50 px-3.5 py-2.5">
        <button type="button" onClick={onToggleAdvanced} className="flex w-full items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
          <span>{formatAdvancedSectionSummary(slugTrimmed, draft.contextWindow, pick)}</span>
          <ChevronDown size={14} className={`transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
        </button>
        {advancedOpen && (
          <div className="mt-3 space-y-3 border-t border-[var(--sep)] pt-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('引擎标识 (ID)', 'Engine ID')}</label>
              <input
                value={draft.slug} readOnly={Boolean(editingEngine)}
                onChange={(e) => onUpdateDraft({ slug: e.target.value.toLowerCase() })}
                className={`h-9 w-full rounded-xl px-3 font-mono text-xs outline-none ${
                  editingEngine
                    ? 'cursor-not-allowed bg-[var(--fill)] text-[var(--ink-2)]'
                    : 'bg-[var(--surface-solid)] ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10'
                }`}
              />
              {slugError && <p className="mt-1 text-[11px] text-[#b91c1c] dark:text-[#fca5a5]">{slugError}</p>}
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('上下文窗口 (Tokens)', 'Context Window (Tokens)')}</label>
              <input
                type="number" min={4096} max={2000000} value={draft.contextWindow}
                onChange={(e) => onUpdateDraft({ contextWindow: e.target.value })}
                className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
              />
              <p className="mt-1 text-[11px] text-[var(--ink-2)]">{pick('用于计算上下文容量条，不了解可保持默认。', 'Used for the context usage bar. Keep default if unsure.')}</p>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
