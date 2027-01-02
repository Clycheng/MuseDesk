import { Check, ChevronDown, ChevronUp, Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { mergeAvailableModels, sliceVisibleModelChips } from '@/features/engines/engineModelHelpers';
import { useT } from '@/lib/i18n';
import { type EngineModelsListRequest, fetchEngineModelsAction } from '@/stores/slices/engineModelsAction';

export interface EngineCardModelsStripProps {
  engineId: string;
  models: readonly string[];
  currentModel?: string;
  selectable: boolean;
  hostOnline: boolean;
  switching?: boolean;
  fetchRequest: EngineModelsListRequest;
  onSelectModel?: (model: string) => void;
  onFlash?: (text: string) => void;
}

export function EngineCardModelsStrip({
  engineId, models, currentModel, selectable, hostOnline, switching = false, fetchRequest, onSelectModel, onFlash,
}: EngineCardModelsStripProps) {
  const { pick } = useT();
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const allModels = mergeAvailableModels(currentModel, fetchedModels, models);
  const { visible, hiddenCount, total } = sliceVisibleModelChips(allModels, currentModel, expanded, 6);
  const activeModel = (currentModel || '').trim();

  const handleRefresh = async () => {
    if (!hostOnline || refreshing) return;
    setRefreshing(true); setNote(null);
    const res = await fetchEngineModelsAction(fetchRequest);
    setRefreshing(false);
    if (res.ok && res.models.length > 0) {
      setFetchedModels(res.models); setNote(res.warning || null);
      onFlash?.(pick(`已刷新 ${res.models.length} 个可选模型`, `Loaded ${res.models.length} available models`));
      return;
    }
    setNote(res.error || res.warning || pick('暂未探测到更多模型', 'No additional models detected'));
  };

  return (
    <div data-testid={`engine-models-strip-${engineId}`} className="space-y-1.5 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
          <span className="font-semibold">{pick('可选模型', 'Available Models')}</span>
          {total > 0 && <span className="font-mono text-[10.5px] text-[var(--ink-3)]">({total})</span>}
          {!selectable && (
            <span className="text-[10.5px] text-[var(--ink-3)]">· {pick('可在 Agent 设置中按需指定', 'Pick per Agent in settings')}</span>
          )}
        </div>
        <button
          type="button"
          data-testid={`engine-models-refresh-${engineId}`}
          disabled={!hostOnline || refreshing}
          onClick={() => void handleRefresh()}
          className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {refreshing ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
          <span>{refreshing ? pick('刷新中…', 'Refreshing…') : pick('刷新模型', 'Refresh Models')}</span>
        </button>
      </div>

      {visible.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {visible.map((model) => {
            const isCurrent = Boolean(activeModel && model === activeModel);
            if (!selectable) {
              return (
                <span
                  key={model}
                  data-testid={`engine-model-chip-${engineId}-${model}`}
                  data-selected={isCurrent ? 'true' : 'false'}
                  className={`inline-flex max-w-full items-center gap-1 rounded-lg px-2 py-0.5 font-mono text-[11px] ring-1 ${
                    isCurrent
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] ring-[var(--accent)]/30'
                      : 'bg-[var(--fill-2)] text-[var(--ink)] ring-black/6 dark:ring-white/10'
                  }`}
                >
                  {isCurrent && <Check size={10} strokeWidth={2.8} className="shrink-0" />}
                  <span className="truncate">{model}</span>
                </span>
              );
            }
            return (
              <button
                key={model}
                type="button"
                data-testid={`engine-model-chip-${engineId}-${model}`}
                data-selected={isCurrent ? 'true' : 'false'}
                disabled={!hostOnline || switching || isCurrent}
                onClick={() => onSelectModel?.(model)}
                className={`inline-flex max-w-full items-center gap-1 rounded-lg px-2 py-0.5 font-mono text-[11px] transition ring-1 disabled:cursor-default ${
                  isCurrent
                    ? 'bg-[var(--accent)] font-semibold text-white ring-[var(--accent)]'
                    : 'bg-[var(--surface-solid)] text-[var(--ink)] ring-black/8 hover:ring-[var(--accent)] disabled:opacity-50 dark:ring-white/12'
                }`}
              >
                {isCurrent && <Check size={10} strokeWidth={2.8} className="shrink-0" />}
                <span className="truncate">{model}</span>
              </button>
            );
          })}

          {(hiddenCount > 0 || (expanded && total > 6)) && (
            <button
              type="button"
              data-testid={`engine-models-expand-${engineId}`}
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              <span>{expanded ? pick('收起', 'Collapse') : pick(`展开全部 ${total} 个`, `Show all ${total}`)}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="text-[11px] text-[var(--ink-3)]">{pick('暂无模型记录，点击右侧刷新探测', 'No models listed yet. Click Refresh to probe.')}</div>
      )}

      {note && <div className="text-[10.5px] text-amber-700 dark:text-amber-300">{note}</div>}
    </div>
  );
}
