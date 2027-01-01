import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Plus, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';
import { hostWS } from '@/lib/ws';
import type { MemoryItem, WsEnvelope } from '@/types/musedesk';
import {
  isMatchingWorkspaceRulesEnvelope, MAX_WORKSPACE_RULE_LENGTH, partitionWorkspaceRules,
  QUICK_WORKSPACE_RULE_TEMPLATES, resolveNextRuleStatus, validateWorkspaceRuleContent,
} from './workspaceRulesHelpers';
import { WorkspaceRulesList } from './WorkspaceRulesList';

export { QUICK_WORKSPACE_RULE_TEMPLATES };

export interface WorkspaceRulesModalProps {
  open: boolean; onClose: () => void; hostOnline: boolean; workspaceId: string;
  workspaceName: string; workspaceColor?: string; initialItems?: MemoryItem[]; onFlash?: (text: string) => void;
}

export function WorkspaceRulesModal({
  open, onClose, hostOnline, workspaceId, workspaceName, workspaceColor, initialItems, onFlash,
}: WorkspaceRulesModalProps) {
  const { pick } = useT();
  const ime = useImeGuard();
  const [items, setItems] = useState<MemoryItem[]>(initialItems ?? []);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const lastWsIdRef = useRef(workspaceId);
  const initialItemsRef = useRef(initialItems);
  initialItemsRef.current = initialItems;

  useEffect(() => {
    if (lastWsIdRef.current !== workspaceId) {
      lastWsIdRef.current = workspaceId;
      setItems(initialItemsRef.current ?? []);
      setEditingId(null);
      setEditingText('');
      setError(null);
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!open || !hostOnline || !workspaceId) return;
    setLoading(true);
    setError(null);
    if (!hostWS.send('workspace.rules.list', '', '', { workspaceId })) setLoading(false);
  }, [open, hostOnline, workspaceId]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (!isMatchingWorkspaceRulesEnvelope(env, workspaceId)) return;
      const b = (env.body || {}) as Record<string, unknown>;
      setLoading(false);
      setSaving(false);
      if (b.ok === false) {
        setError(String(b.error || pick('操作失败', 'Action failed')));
        return;
      }
      setError(null);
      if (Array.isArray(b.items)) setItems(b.items as MemoryItem[]);
      if (env.type === 'workspace.rules.upsert.result') {
        setDraft('');
        setEditingId(null);
        setEditingText('');
        onFlash?.(pick('空间规矩已保存并自动注入本空间全员', 'Workspace rule saved'));
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [open, workspaceId, pick, onFlash]);

  const { activeItems, archivedItems } = useMemo(() => partitionWorkspaceRules(items), [items]);

  const submitRule = (content: string, id?: string) => {
    if (!hostOnline) return;
    const validated = validateWorkspaceRuleContent(content, pick);
    if (!validated.ok) {
      if (validated.error) setError(validated.error);
      return;
    }
    setSaving(true);
    setError(null);
    const ok = hostWS.send('workspace.rules.upsert', '', '', { workspaceId, ...(id ? { id } : {}), content: validated.content, locked: true });
    if (!ok) {
      setSaving(false);
      setError(pick('主机离线，无法保存', 'Host offline'));
    }
  };

  const toggleStatus = (item: MemoryItem) => {
    if (!hostOnline) return;
    setError(null);
    hostWS.send('workspace.rules.setStatus', '', '', { workspaceId, id: item.id, status: resolveNextRuleStatus(item.status) });
  };

  const deleteRule = (id: string) => {
    if (!hostOnline) return;
    setError(null);
    hostWS.send('workspace.rules.delete', '', '', { workspaceId, id });
  };

  if (!open) return null;

  const modalNode = (
    <div
      data-testid="workspace-rules-modal"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-[74] flex items-center justify-center bg-black/35 p-3 backdrop-blur-md sm:p-5"
    >
      <div className="flex max-h-[84dvh] w-full max-w-[580px] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-2xl ring-1 ring-black/8 dark:ring-white/10">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles size={15} className="shrink-0 text-amber-500" />
              <h2 className="truncate text-base font-bold text-[var(--ink)]">{pick('我的空间规矩与偏好档案', 'Workspace Rules & Preferences')}</h2>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspaceColor || '#0071e3' }} />
                {workspaceName}
              </span>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--ink-2)]">
              {pick(`活跃 ${activeItems.length}/30 条 · 仅在当前空间内全员自动遵守，绝不跨空间混读`, `${activeItems.length}/30 active · Scoped strictly to this workspace`)}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]">
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="flex items-start gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-[#065f46] dark:text-[#a7f3d0]">
            <ShieldCheck size={15} className="mt-0.5 shrink-0" />
            <span>{pick('写在这里的规矩会自动注入本空间所有单聊与群聊（越用越懂你），切换其他空间完全隔离零串味。', 'Rules here apply automatically to all chats & groups in this workspace only.')}</span>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick('常用规矩速选（一键添加）', 'Quick Templates')}</div>
            <div className="flex flex-wrap gap-1.5" data-testid="workspace-rules-templates">
              {QUICK_WORKSPACE_RULE_TEMPLATES.map((tpl, idx) => (
                <button
                  key={tpl} type="button" data-testid={`rule-template-${idx}`} disabled={!hostOnline || saving}
                  onClick={() => submitRule(tpl)}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45"
                >
                  <Plus size={11} className="text-[var(--accent)]" />
                  <span className="max-w-[240px] truncate">{tpl}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <input
              data-testid="workspace-rule-input" value={draft} maxLength={MAX_WORKSPACE_RULE_LENGTH}
              onChange={(e) => setDraft(e.target.value)} onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd}
              onKeyDown={(e) => { if (e.key === 'Enter' && draft.trim() && !ime.shouldSuppressConfirmKey(e)) submitRule(draft); }}
              placeholder={pick('输入一条本空间规矩（例如：周报只给结果和阻塞，不写流水账）', 'Add a rule for this workspace (<= 300 chars)')}
              className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
            <button
              type="button" data-testid="workspace-rule-add-btn" disabled={!hostOnline || saving || !draft.trim()}
              onClick={() => submitRule(draft)}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[#0071e3] px-3.5 text-xs font-semibold text-white disabled:opacity-45"
            >
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Plus size={13} />}
              <span>{pick('添加规矩', 'Add')}</span>
            </button>
          </div>

          {error && <div role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{error}</div>}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--ink-2)]">
              <Loader2 size={14} className="animate-spin" />
              <span>{pick('读取空间规矩…', 'Loading rules…')}</span>
            </div>
          ) : (
            <WorkspaceRulesList
              activeItems={activeItems} archivedItems={archivedItems} editingId={editingId} editingText={editingText}
              onChangeEditingText={setEditingText}
              onStartEdit={(it) => { setEditingId(it.id); setEditingText(it.content); }}
              onCancelEdit={() => setEditingId(null)}
              onSubmitEdit={(text, id) => submitRule(text, id)}
              onToggleStatus={toggleStatus} onDeleteRule={deleteRule}
            />
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
