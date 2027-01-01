import { Check, Pencil, Trash2, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { MemoryItem } from '@/types/musedesk';
import { MAX_WORKSPACE_RULE_LENGTH } from './workspaceRulesHelpers';

export interface WorkspaceRulesListProps {
  activeItems: MemoryItem[];
  archivedItems: MemoryItem[];
  editingId: string | null;
  editingText: string;
  onChangeEditingText: (val: string) => void;
  onStartEdit: (item: MemoryItem) => void;
  onCancelEdit: () => void;
  onSubmitEdit: (content: string, id: string) => void;
  onToggleStatus: (item: MemoryItem) => void;
  onDeleteRule: (id: string) => void;
}

export function WorkspaceRulesList({
  activeItems,
  archivedItems,
  editingId,
  editingText,
  onChangeEditingText,
  onStartEdit,
  onCancelEdit,
  onSubmitEdit,
  onToggleStatus,
  onDeleteRule,
}: WorkspaceRulesListProps) {
  const { pick } = useT();

  return (
    <div className="space-y-3">
      <div className="space-y-1.5" data-testid="workspace-rules-active-list">
        <div className="text-[11px] font-semibold text-[var(--ink-2)]">
          {pick(`生效中（${activeItems.length}）`, `Active (${activeItems.length})`)}
        </div>
        {activeItems.length === 0 ? (
          <p className="rounded-xl bg-[var(--fill-2)] px-3 py-3 text-xs text-[var(--ink-2)]">
            {pick('还没有本空间规矩，点上方速选模板或直接输入即可立刻生效。', 'No active rules yet.')}
          </p>
        ) : (
          activeItems.map((it) => (
            <div key={it.id} data-testid={`workspace-rule-item-${it.id}`} className="flex items-start justify-between gap-2 rounded-xl bg-[var(--fill-2)] px-3 py-2.5">
              {editingId === it.id ? (
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <input
                    value={editingText}
                    maxLength={MAX_WORKSPACE_RULE_LENGTH}
                    onChange={(e) => onChangeEditingText(e.target.value)}
                    className="h-8 min-w-0 flex-1 rounded-lg bg-[var(--surface-solid)] px-2.5 text-xs outline-none ring-1 ring-[var(--accent)]"
                  />
                  <button type="button" onClick={() => onSubmitEdit(editingText, it.id)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#0071e3] text-white"><Check size={13} /></button>
                  <button type="button" onClick={onCancelEdit} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--fill)] text-[var(--ink-2)]"><X size={13} /></button>
                </div>
              ) : (
                <>
                  <p className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink)]">{it.content}</p>
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" onClick={() => onToggleStatus(it)} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">{pick('停用', 'Pause')}</button>
                    <button type="button" aria-label="edit rule" onClick={() => onStartEdit(it)} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]"><Pencil size={12} /></button>
                    <button type="button" aria-label="delete rule" onClick={() => onDeleteRule(it.id)} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:text-red-500"><Trash2 size={12} /></button>
                  </div>
                </>
              )}
            </div>
          ))
        )}
      </div>

      {archivedItems.length > 0 && (
        <div className="space-y-1.5" data-testid="workspace-rules-archived-list">
          <div className="text-[11px] font-semibold text-[var(--ink-3)]">
            {pick(`已停用（${archivedItems.length}）`, `Paused (${archivedItems.length})`)}
          </div>
          {archivedItems.map((it) => (
            <div key={it.id} className="flex items-start justify-between gap-2 rounded-xl bg-[var(--fill-2)]/60 px-3 py-2 opacity-75">
              <p className="min-w-0 flex-1 text-xs line-through text-[var(--ink-2)]">{it.content}</p>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" onClick={() => onToggleStatus(it)} className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink)]">{pick('启用', 'Enable')}</button>
                <button type="button" aria-label="delete archived rule" onClick={() => onDeleteRule(it.id)} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:text-red-500"><Trash2 size={12} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
