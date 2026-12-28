import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Copy, Download, Loader2, ShieldCheck, Upload, Users, X } from 'lucide-react';
import { getHostEngineList, isEngineReady, toBackendEngineId } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { Agent, Host, MemoryItem, Thread, WsEnvelope } from '@/types/musedesk';
import {
  buildSanitizedTeamBundle,
  parseAndValidateTeamBundle,
  redactBundleSecrets,
  scanBundleSecrets,
} from './teamBundleSchema';

export function shouldResetTeamBundleState(
  prevOpen: boolean,
  nextOpen: boolean,
  prevWsId: string | null,
  nextWsId: string,
): boolean {
  return nextOpen && (!prevOpen || prevWsId !== nextWsId);
}

export interface TeamBundleModalProps {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  hostOnline: boolean;
  workspaceId: string;
  workspaceName: string;
  workspaceColor?: string;
  agents: Agent[];
  groups: Thread[];
  initialTab?: 'export' | 'import';
  initialImportJson?: string;
  onFlash?: (text: string) => void;
}

export function TeamBundleModal(props: TeamBundleModalProps) {
  const { open, onClose, host, hostOnline, workspaceId, workspaceName, workspaceColor, agents, groups, initialTab = 'export', initialImportJson = '', onFlash } = props;
  const { pick } = useT();
  const [tab, setTab] = useState<'export' | 'import'>(initialTab);
  const [bundleName, setBundleName] = useState(`${workspaceName} 团队班底`);
  const [description, setDescription] = useState('');
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>(() => agents.map((a) => a.id));
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>(() => groups.map((g) => g.id));
  const [includeRules, setIncludeRules] = useState(false);
  const [workspaceRules, setWorkspaceRules] = useState<MemoryItem[]>([]);
  const [redactedOnce, setRedactedOnce] = useState(false);
  const [copied, setCopied] = useState(false);

  const [importJson, setImportJson] = useState(initialImportJson);
  const [targetEngine, setTargetEngine] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{ createdAgentIds: string[]; createdGroupIds: string[]; importedRuleCount: number; warnings: string[] } | null>(null);

  const prevOpenRef = useRef(false);
  const prevWsIdRef = useRef<string | null>(null);
  const latestScopeDataRef = useRef({ workspaceName, agents, groups });
  latestScopeDataRef.current = { workspaceName, agents, groups };

  useEffect(() => {
    if (shouldResetTeamBundleState(prevOpenRef.current, open, prevWsIdRef.current, workspaceId)) {
      const snap = latestScopeDataRef.current;
      setBundleName(`${snap.workspaceName} 团队班底`.slice(0, 48));
      setDescription('');
      setSelectedAgentIds(snap.agents.map((a) => a.id));
      setSelectedGroupIds(snap.groups.map((g) => g.id));
      setIncludeRules(false);
      setWorkspaceRules([]);
      setRedactedOnce(false);
      setImportError(null);
      setImportResult(null);
    }
    prevOpenRef.current = open;
    prevWsIdRef.current = open ? workspaceId : null;
  }, [open, workspaceId]);

  useEffect(() => {
    if (!open || !includeRules || !hostOnline || !workspaceId) return;
    hostWS.send('workspace.rules.list', '', '', { workspaceId });
  }, [open, includeRules, hostOnline, workspaceId]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (!env?.type) return;
      const b = (env.body || {}) as Record<string, unknown>;
      if (env.type === 'workspace.rules.list.result' && b.ok !== false && b.workspaceId === workspaceId && Array.isArray(b.items)) {
        setWorkspaceRules(b.items as MemoryItem[]);
      } else if (env.type === 'team.bundle.import.result') {
        setImporting(false);
        if (b.ok === false) {
          setImportError(String(b.error || pick('导入失败', 'Import failed')));
          return;
        }
        const res = {
          createdAgentIds: Array.isArray(b.createdAgentIds) ? (b.createdAgentIds as string[]) : [],
          createdGroupIds: Array.isArray(b.createdGroupIds) ? (b.createdGroupIds as string[]) : [],
          importedRuleCount: Number(b.importedRuleCount ?? 0),
          warnings: Array.isArray(b.warnings) ? (b.warnings as string[]) : [],
        };
        setImportError(null);
        setImportResult(res);
        onFlash?.(pick(`已导入 ${res.createdAgentIds.length} 位成员与 ${res.createdGroupIds.length} 个群聊`, 'Team bundle imported'));
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [open, workspaceId, pick, onFlash]);

  const readyEngines = useMemo(
    () => getHostEngineList(host).filter((e) => isEngineReady(host, e.engine)),
    [host],
  );

  const exportBundle = useMemo(() => {
    const raw = buildSanitizedTeamBundle({
      bundleName,
      description,
      agents: agents.filter((a) => selectedAgentIds.includes(a.id)),
      groups: groups.filter((g) => selectedGroupIds.includes(g.id)),
      workspaceRules,
      includeRules,
    });
    return redactedOnce ? redactBundleSecrets(raw) : raw;
  }, [bundleName, description, agents, selectedAgentIds, groups, selectedGroupIds, workspaceRules, includeRules, redactedOnce]);

  const secretFindings = useMemo(() => scanBundleSecrets(exportBundle), [exportBundle]);
  const exportJsonText = useMemo(() => JSON.stringify(exportBundle, null, 2), [exportBundle]);
  const validation = useMemo(() => parseAndValidateTeamBundle(importJson), [importJson]);

  const handleCopyJson = async () => {
    const ok = await copyTextWithFallback(exportJsonText);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
    onFlash?.(pick('已复制脱敏班底 JSON，可直接发给队友导入', 'Sanitized team bundle copied'));
  };

  const handleDownloadJson = () => {
    const blob = new Blob([exportJsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(bundleName.trim() || 'musedesk-team').replace(/[^\w\u4e00-\u9fa5-]+/g, '-')}.musedesk-team.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImportJson(String(reader.result || ''));
    reader.readAsText(file, 'utf-8');
  };

  const handleImport = () => {
    if (importing || !hostOnline || !validation.ok) return;
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    const sent = hostWS.send('team.bundle.import', '', '', {
      workspaceId,
      ...(targetEngine ? { targetEngine: toBackendEngineId(targetEngine) } : {}),
      bundle: validation.bundle,
    });
    if (!sent) {
      setImporting(false);
      setImportError(pick('主机离线，无法导入班底', 'Host offline'));
    }
  };

  if (!open) return null;

  const modalNode = (
    <div
      data-testid="team-bundle-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !importing) onClose();
      }}
      className="fixed inset-0 z-[74] flex items-center justify-center bg-black/35 p-3 backdrop-blur-md sm:p-5"
    >
      <div className="flex max-h-[86dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-2xl ring-1 ring-black/8 dark:ring-white/10">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <Users size={15} className="shrink-0 text-[var(--accent)]" />
            <h2 className="truncate text-base font-bold text-[var(--ink)]">{pick('脱敏 AI 团队班底分享 / 导入', 'Share / Import Team Bundle')}</h2>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspaceColor || '#0071e3' }} />
              {workspaceName}
            </span>
          </div>
          <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]">
            <X size={15} />
          </button>
        </div>

        <div className="shrink-0 border-b border-[var(--sep)] px-5 py-2">
          <div className="inline-flex rounded-full bg-[var(--fill)] p-0.5 text-xs font-semibold">
            <button type="button" data-testid="bundle-tab-export" onClick={() => setTab('export')} className={`rounded-full px-3.5 py-1 ${tab === 'export' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}>{pick('导出分享包', 'Export Bundle')}</button>
            <button type="button" data-testid="bundle-tab-import" onClick={() => setTab('import')} className={`rounded-full px-3.5 py-1 ${tab === 'import' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}>{pick('导入班底', 'Import Bundle')}</button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          {tab === 'export' ? (
            <>
              <div className="flex items-start gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-[#065f46] dark:text-[#a7f3d0]">
                <ShieldCheck size={15} className="mt-0.5 shrink-0" />
                <span>{pick('已自动剥离 API Key、本机绝对路径、历史聊天记录、交付物、跨群信任白名单与权限提权位；纯本地导出不经过任何云端模板库。', 'API keys, local paths, chat history, deliverables, and admin flags are stripped automatically.')}</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input value={bundleName} maxLength={48} onChange={(e) => setBundleName(e.target.value)} placeholder={pick('班底名称', 'Bundle name')} className="h-9 rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
                <input value={description} maxLength={240} onChange={(e) => setDescription(e.target.value)} placeholder={pick('一句话简介（可选）', 'Short description (optional)')} className="h-9 rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`成员（已选 ${selectedAgentIds.length}/${agents.length}）`, `Agents (${selectedAgentIds.length}/${agents.length})`)}</div>
                <div className="flex flex-wrap gap-1.5">
                  {agents.map((a) => {
                    const checked = selectedAgentIds.includes(a.id);
                    return (
                      <button key={a.id} type="button" onClick={() => setSelectedAgentIds((p) => (checked ? p.filter((x) => x !== a.id) : [...p, a.id]))} className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${checked ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-[var(--accent)]/40' : 'bg-[var(--fill-2)] text-[var(--ink-2)] ring-transparent'}`}>
                        {a.name}{a.role ? ` · ${a.role}` : ''}
                      </button>
                    );
                  })}
                </div>
              </div>

              {groups.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`群聊与工作流（已选 ${selectedGroupIds.length}/${groups.length}）`, `Groups (${selectedGroupIds.length}/${groups.length})`)}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {groups.map((g) => {
                      const checked = selectedGroupIds.includes(g.id);
                      return (
                        <button key={g.id} type="button" onClick={() => setSelectedGroupIds((p) => (checked ? p.filter((x) => x !== g.id) : [...p, g.id]))} className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${checked ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-[var(--accent)]/40' : 'bg-[var(--fill-2)] text-[var(--ink-2)] ring-transparent'}`}>
                          {g.name}{g.workflow ? ` (${g.workflow.steps.length}步)` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--fill-2)] px-3 py-2 text-xs text-[var(--ink)]">
                <input type="checkbox" data-testid="bundle-include-rules" checked={includeRules} onChange={(e) => setIncludeRules(e.target.checked)} />
                <span>{pick('附带当前空间活跃规矩（默认关闭，勾选前请确认无隐私信息）', 'Include active workspace rules (off by default)')}</span>
              </label>

              {secretFindings.length > 0 && (
                <div data-testid="bundle-secret-warning" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                  <div className="flex items-start gap-2">
                    <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                    <span>{pick(`在自由文本中检测到 ${secretFindings.length} 处疑似密钥/邮箱/本机路径（如 ${secretFindings[0].sample}），建议先一键脱敏。`, `Detected ${secretFindings.length} possible secrets/paths in free text.`)}</span>
                  </div>
                  <button type="button" data-testid="bundle-redact-btn" onClick={() => setRedactedOnce(true)} className="rounded-full bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white">
                    {pick('一键打码脱敏', 'Redact All')}
                  </button>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button type="button" data-testid="bundle-copy-btn" disabled={exportBundle.agents.length === 0} onClick={handleCopyJson} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink)] disabled:opacity-45">
                  {copied ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                  <span>{copied ? pick('已复制 JSON', 'Copied') : pick('一键复制 JSON', 'Copy JSON')}</span>
                </button>
                <button type="button" data-testid="bundle-download-btn" disabled={exportBundle.agents.length === 0} onClick={handleDownloadJson} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0071e3] px-4 text-xs font-semibold text-white disabled:opacity-45">
                  <Download size={13} />
                  <span>{pick('下载 .musedesk-team.json', 'Download JSON')}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('粘贴班底 JSON 或上传 .json 文件', 'Paste JSON or upload file')}</span>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)]">
                  <Upload size={11} />
                  <span>{pick('选择文件', 'Upload .json')}</span>
                  <input type="file" accept=".json,application/json" className="hidden" onChange={(e) => handleFileUpload(e.target.files?.[0])} />
                </label>
              </div>
              <textarea
                data-testid="bundle-import-textarea"
                rows={5}
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                placeholder='{"schemaVersion":1,"kind":"musedesk.team_bundle",...}'
                className="w-full rounded-xl bg-[var(--fill-2)] p-3 font-mono text-[11.5px] outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />

              {importJson.trim() && !validation.ok && (
                <div role="alert" data-testid="bundle-import-invalid" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">
                  {validation.error}
                </div>
              )}

              {validation.ok && (
                <div data-testid="bundle-import-preview" className="space-y-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)] p-3.5 text-xs">
                  <div className="font-bold text-[var(--ink)]">{validation.bundle.bundleName}</div>
                  {validation.bundle.description && <p className="text-[var(--ink-2)]">{validation.bundle.description}</p>}
                  <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-[var(--ink-2)]">
                    <span className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5">{pick(`${validation.bundle.agents.length} 位成员`, `${validation.bundle.agents.length} agents`)}</span>
                    <span className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5">{pick(`${validation.bundle.groups.length} 个群聊`, `${validation.bundle.groups.length} groups`)}</span>
                    <span className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5">{pick(`${validation.bundle.workspaceRules?.length ?? 0} 条附带规矩`, `${validation.bundle.workspaceRules?.length ?? 0} rules`)}</span>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">{pick(`目标空间：${workspaceName}`, `Target: ${workspaceName}`)}</span>
                  </div>
                  {readyEngines.length > 0 && (
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-[11px] text-[var(--ink-2)]">{pick('绑定本机就绪引擎：', 'Bind engine:')}</span>
                      <select value={targetEngine} onChange={(e) => setTargetEngine(e.target.value)} className="h-7 rounded-lg bg-[var(--surface-solid)] px-2 text-xs outline-none">
                        <option value="">{pick('自动选择本机首个就绪引擎', 'Auto (first ready engine)')}</option>
                        {readyEngines.map((e) => (
                          <option key={e.engine} value={e.engine}>{e.displayName || e.engine}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {importError && <div role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{importError}</div>}
              {importResult && (
                <div data-testid="bundle-import-success" className="space-y-1 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                  <div className="font-semibold">{pick(`导入成功：新建 ${importResult.createdAgentIds.length} 位成员、${importResult.createdGroupIds.length} 个群聊、${importResult.importedRuleCount} 条空间规矩`, 'Import succeeded')}</div>
                  {importResult.warnings.length > 0 && <div className="text-[11px] opacity-90">{importResult.warnings.join('；')}</div>}
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  data-testid="bundle-import-submit-btn"
                  disabled={importing || !hostOnline || !validation.ok}
                  onClick={handleImport}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0071e3] px-4 text-xs font-semibold text-white disabled:opacity-45"
                >
                  {importing && <Loader2 size={13} className="animate-spin" />}
                  <span>{importing ? pick('正在导入…', 'Importing…') : pick('一键导入到当前空间', 'Import into Workspace')}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
