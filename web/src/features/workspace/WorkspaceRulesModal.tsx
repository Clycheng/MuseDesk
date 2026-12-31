import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Loader2, Pencil, Plus, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';
import { hostWS } from '@/lib/ws';
import type { MemoryItem, WsEnvelope } from '@/types/musedesk';

export const QUICK_WORKSPACE_RULE_TEMPLATES = [
  '先说结论，再给关键依据与细节，不写空话套话',
  '默认中文沟通；代码、注释与 Git commit message 使用规范英文',
  '修改线上配置、删除文件或执行破坏性操作前，必须先列明影响并确认',
  '严禁编造事实或未运行的测试结果，缺信息或遇阻塞直接说明原因',
] as const;

export interface WorkspaceRulesModalProps {
  open: boolean;
  onClose: () => void;
  hostOnline: boolean;
  workspaceId: string;
  workspaceName: string;
  workspaceColor?: string;
  initialItems?: MemoryItem[];
  onFlash?: (text: string) => void;
}

export function WorkspaceRulesModal({
  open,
  onClose,
  hostOnline,
  workspaceId,
  workspaceName,
  workspaceColor,
  initialItems,
  onFlash,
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
      if (!env?.type || !env.type.startsWith('workspace.rules.')) return;
      const b = (env.body || {}) as Record<string, unknown>;
      if (typeof b.workspaceId === 'string' && b.workspaceId !== workspaceId) return;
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

  const activeItems = useMemo(() => items.filter((it) => it.status !== 'archived'), [items]);
  const archivedItems = useMemo(() => items.filter((it) => it.status === 'archived'), [items]);

  const submitRule = (content: string, id?: string) => {
    const clean = content.trim();
    if (!clean || !hostOnline) return;
    if (clean.length > 300) {
      setError(pick('单条规矩不能超过 300 字', 'Rule must be <= 300 characters'));
      return;
    }
    setSaving(true);
    setError(null);
    const ok = hostWS.send('workspace.rules.upsert', '', '', { workspaceId, ...(id ? { id } : {}), content: clean, locked: true });
    if (!ok) {
      setSaving(false);
      setError(pick('主机离线，无法保存', 'Host offline'));
    }
  };

  const toggleStatus = (item: MemoryItem) => {
    if (!hostOnline) return;
    const next = item.status === 'archived' ? 'active' : 'archived';
    setError(null);
    hostWS.send('workspace.rules.setStatus', '', '', { workspaceId, id: item.id, status: next });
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
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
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
                  key={tpl}
                  type="button"
                  data-testid={`rule-template-${idx}`}
                  disabled={!hostOnline || saving}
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
              data-testid="workspace-rule-input"
              value={draft}
              maxLength={300}
              onChange={(e) => setDraft(e.target.value)}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={ime.onCompositionEnd}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && draft.trim()) {
                  if (ime.shouldSuppressConfirmKey(e)) return;
                  submitRule(draft);
                }
              }}
              placeholder={pick('输入一条本空间规矩（例如：周报只给结果和阻塞，不写流水账）', 'Add a rule for this workspace (<= 300 chars)')}
              className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
            <button
              type="button"
              data-testid="workspace-rule-add-btn"
              disabled={!hostOnline || saving || !draft.trim()}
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
            <div className="space-y-3">
              <div className="space-y-1.5" data-testid="workspace-rules-active-list">
                <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`生效中（${activeItems.length}）`, `Active (${activeItems.length})`)}</div>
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
                            maxLength={300}
                            onChange={(e) => setEditingText(e.target.value)}
                            className="h-8 min-w-0 flex-1 rounded-lg bg-[var(--surface-solid)] px-2.5 text-xs outline-none ring-1 ring-[var(--accent)]"
                          />
                          <button type="button" onClick={() => submitRule(editingText, it.id)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#0071e3] text-white"><Check size={13} /></button>
                          <button type="button" onClick={() => setEditingId(null)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--fill)] text-[var(--ink-2)]"><X size={13} /></button>
                        </div>
                      ) : (
                        <>
                          <p className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink)]">{it.content}</p>
                          <div className="flex shrink-0 items-center gap-1">
                            <button type="button" onClick={() => toggleStatus(it)} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">{pick('停用', 'Pause')}</button>
                            <button type="button" aria-label="edit rule" onClick={() => { setEditingId(it.id); setEditingText(it.content); }} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]"><Pencil size={12} /></button>
                            <button type="button" aria-label="delete rule" onClick={() => deleteRule(it.id)} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:text-red-500"><Trash2 size={12} /></button>
                          </div>
                        </>
                      )}
                    </div>
                  ))
                )}
              </div>

              {archivedItems.length > 0 && (
                <div className="space-y-1.5" data-testid="workspace-rules-archived-list">
                  <div className="text-[11px] font-semibold text-[var(--ink-3)]">{pick(`已停用（${archivedItems.length}）`, `Paused (${archivedItems.length})`)}</div>
                  {archivedItems.map((it) => (
                    <div key={it.id} className="flex items-start justify-between gap-2 rounded-xl bg-[var(--fill-2)]/60 px-3 py-2 opacity-75">
                      <p className="min-w-0 flex-1 text-xs line-through text-[var(--ink-2)]">{it.content}</p>
                      <div className="flex shrink-0 items-center gap-1">
                        <button type="button" onClick={() => toggleStatus(it)} className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink)]">{pick('启用', 'Enable')}</button>
                        <button type="button" aria-label="delete archived rule" onClick={() => deleteRule(it.id)} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:text-red-500"><Trash2 size={12} /></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
