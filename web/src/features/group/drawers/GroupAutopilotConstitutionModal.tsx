import { AlertTriangle, FileText, Loader2, RefreshCw, Save, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUTOPILOT_CONSTITUTION_TIMEOUT_MS, formatAutopilotConstitutionBytes, formatAutopilotConstitutionError,
  matchesConstitutionDocPath, MAX_AUTOPILOT_CONSTITUTION_BYTES, measureUtf8Bytes,
} from '@/features/group/drawers/autopilotConstitutionHelpers';
import { useT } from '@/lib/i18n';
import type { AutopilotConstitutionDoc } from '@/types/musedesk';

export interface GroupAutopilotConstitutionModalProps {
  constitutionPath: string; hostOffline: boolean; doc?: AutopilotConstitutionDoc | null;
  onRead: (constitutionPath: string) => boolean;
  onSave: (constitutionPath: string, content: string, expectedSha256: string) => boolean;
  onFlash?: (msg: string) => void; onClose: () => void;
}

export function GroupAutopilotConstitutionModal({
  constitutionPath, hostOffline, doc, onRead, onSave, onFlash, onClose,
}: GroupAutopilotConstitutionModalProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const initDoc = matchesConstitutionDocPath(doc, constitutionPath) ? doc : null;
  const [loadedDoc, setLoadedDoc] = useState<AutopilotConstitutionDoc | null>(() => initDoc);
  const [draft, setDraft] = useState(() => initDoc?.content ?? '');
  const [baseSha, setBaseSha] = useState(() => initDoc?.sha256 ?? '');
  const [loading, setLoading] = useState(() => !initDoc && !hostOffline);
  const [saving, setSaving] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [conflictDoc, setConflictDoc] = useState<AutopilotConstitutionDoc | null>(() => (initDoc?.errorCode === 'conflict' ? initDoc : null));
  const [errorMsg, setErrorMsg] = useState(() => (initDoc?.errorCode ? formatAutopilotConstitutionError(initDoc.errorCode, initDoc.error, isZh) : ''));
  const timerRef = useRef<number | null>(null);
  const lastHandledTsRef = useRef<number>(initDoc?.updatedAtMs ?? 0);
  const onReadRef = useRef(onRead); onReadRef.current = onRead;
  const onCloseRef = useRef(onClose); onCloseRef.current = onClose;
  const onFlashRef = useRef(onFlash); onFlashRef.current = onFlash;
  const isZhRef = useRef(isZh); isZhRef.current = isZh;
  const hostOfflineRef = useRef(hostOffline); hostOfflineRef.current = hostOffline;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null; }
  }, []);
  const startTimeout = useCallback(() => {
    clearTimer();
    timerRef.current = window.setTimeout(() => { timerRef.current = null; setLoading(false); setSaving(false); setTimedOut(true); }, AUTOPILOT_CONSTITUTION_TIMEOUT_MS);
  }, [clearTimer]);
  const triggerRead = useCallback(() => {
    setTimedOut(false); setErrorMsg(''); setConflictDoc(null);
    if (hostOfflineRef.current) {
      setLoading(false);
      setErrorMsg(isZhRef.current ? '主机当前离线，无法拉取宪法文件。' : 'Host is offline. Cannot load constitution file.');
      return;
    }
    if (!onReadRef.current(constitutionPath)) { setLoading(false); return; }
    setLoading(true); startTimeout();
  }, [constitutionPath, startTimeout]);

  useEffect(() => { triggerRead(); return () => clearTimer(); }, [clearTimer, triggerRead]);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!matchesConstitutionDocPath(doc, constitutionPath) || doc.updatedAtMs === lastHandledTsRef.current) return;
    lastHandledTsRef.current = doc.updatedAtMs;
    clearTimer(); setTimedOut(false);
    const curZh = isZhRef.current;
    if (doc.action === 'read') {
      setLoading(false); setSaving(false); setConflictDoc(null); setLoadedDoc(doc);
      if (doc.errorCode) { setErrorMsg(formatAutopilotConstitutionError(doc.errorCode, doc.error, curZh)); return; }
      setDraft(doc.content); setBaseSha(doc.sha256); setErrorMsg('');
      return;
    }
    setSaving(false);
    if (doc.saved) {
      setLoadedDoc(doc); setDraft(doc.content); setBaseSha(doc.sha256); setConflictDoc(null); setErrorMsg('');
      onFlashRef.current?.(curZh ? `已保存 ${doc.constitutionPath || constitutionPath}` : `Saved ${doc.constitutionPath || constitutionPath}`);
    } else if (doc.errorCode === 'conflict') {
      setConflictDoc(doc); setErrorMsg(formatAutopilotConstitutionError('conflict', doc.error, curZh));
    } else {
      if (doc.errorCode === 'truncated') setLoadedDoc(doc);
      setErrorMsg(formatAutopilotConstitutionError(doc.errorCode, doc.error, curZh));
    }
  }, [clearTimer, constitutionPath, doc]);

  const byteCount = measureUtf8Bytes(draft);
  const overLimit = byteCount > MAX_AUTOPILOT_CONSTITUTION_BYTES;
  const isTruncated = Boolean(loadedDoc?.truncated);
  const hasReadError = Boolean(loadedDoc?.action === 'read' && loadedDoc.errorCode);
  const canSave = !hostOffline && !loading && !saving && !isTruncated && !hasReadError && !overLimit && !conflictDoc && !timedOut;

  const handleSave = () => {
    if (!canSave) return;
    setTimedOut(false); setErrorMsg('');
    if (!onSave(constitutionPath, draft, baseSha)) return;
    setSaving(true); startTimeout();
  };
  const handleReloadLatest = () => {
    if (!conflictDoc) return;
    setDraft(conflictDoc.content); setBaseSha(conflictDoc.sha256);
    setLoadedDoc({ ...conflictDoc, errorCode: undefined, error: undefined });
    setConflictDoc(null); setErrorMsg('');
  };

  return (
    <div
      data-testid="group-autopilot-constitution-modal" role="dialog" aria-modal="true"
      aria-label={pick('群产品宪法编辑器', 'Group Constitution Editor')}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-[2px]"
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-solid)] shadow-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <FileText size={15} className="shrink-0 text-[var(--accent)]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[var(--ink)]">{pick('群产品宪法', 'Group Constitution')}</div>
              <div data-testid="group-autopilot-constitution-modal-path" className="truncate font-mono text-[11px] text-[var(--ink-2)]">{loadedDoc?.constitutionPath || constitutionPath}</div>
            </div>
          </div>
          <button type="button" aria-label={pick('关闭', 'Close')} onClick={onClose} className="rounded-lg p-1.5 text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]"><X size={16} /></button>
        </div>

        <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-4">
          {timedOut && (
            <div data-testid="group-autopilot-constitution-timeout" role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              <span>{pick('当前节点版本过旧或连接超时，请升级节点后重试', 'Node version is outdated or request timed out. Upgrade the node and retry.')}</span>
              <button type="button" onClick={triggerRead} className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold hover:bg-amber-500/30"><RefreshCw size={11} /><span>{pick('重试', 'Retry')}</span></button>
            </div>
          )}
          {isTruncated && (
            <div data-testid="group-autopilot-constitution-truncated" role="status" className="flex items-start gap-2 rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" /><span>{formatAutopilotConstitutionError('truncated', loadedDoc?.error, isZh)}</span>
            </div>
          )}
          {conflictDoc && (
            <div data-testid="group-autopilot-constitution-conflict" role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-500/12 px-3 py-2 text-xs text-red-600 dark:text-red-300">
              <span>{formatAutopilotConstitutionError('conflict', conflictDoc.error, isZh)}</span>
              <button type="button" data-testid="group-autopilot-constitution-reload" onClick={handleReloadLatest} className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110"><RefreshCw size={11} /><span>{pick('一键重载最新版', 'Reload Latest')}</span></button>
            </div>
          )}
          {!conflictDoc && !isTruncated && errorMsg && (
            <div data-testid="group-autopilot-constitution-modal-error" role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">{errorMsg}</div>
          )}
          {loading ? (
            <div data-testid="group-autopilot-constitution-loading" className="flex min-h-[240px] items-center justify-center gap-2 text-xs text-[var(--ink-2)]">
              <Loader2 size={15} className="animate-spin text-[var(--accent)]" /><span>{pick('正在读取宪法文件…', 'Loading constitution file…')}</span>
            </div>
          ) : (
            <textarea
              data-testid="group-autopilot-constitution-textarea" value={draft} readOnly={isTruncated || hasReadError || hostOffline}
              onChange={(e) => setDraft(e.target.value)} spellCheck={false} rows={14}
              aria-label={pick('群产品宪法正文', 'Group constitution content')}
              className="min-h-[240px] w-full flex-1 resize-y rounded-xl bg-[var(--fill-2)] p-3 font-mono text-xs leading-relaxed text-[var(--ink)] ring-1 ring-black/8 outline-none focus:ring-2 focus:ring-[var(--accent)] read-only:opacity-80 dark:ring-white/12"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-3">
          <span data-testid="group-autopilot-constitution-bytes" className={`font-mono text-[11px] font-semibold ${overLimit ? 'text-red-600 dark:text-red-400' : 'text-[var(--ink-2)]'}`}>{formatAutopilotConstitutionBytes(byteCount)}</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="h-8 rounded-lg bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] hover:brightness-95">{pick('关闭', 'Close')}</button>
            <button type="button" data-testid="group-autopilot-constitution-modal-save" disabled={!canSave} onClick={handleSave} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45">
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}<span>{saving ? pick('保存中…', 'Saving…') : pick('保存', 'Save')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
