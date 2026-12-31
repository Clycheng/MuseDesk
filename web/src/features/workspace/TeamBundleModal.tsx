import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Users, X } from 'lucide-react';
import { getHostEngineList, isEngineReady, toBackendEngineId } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { Agent, Host, MemoryItem, Thread, WsEnvelope } from '@/types/musedesk';
import { buildSanitizedTeamBundle, parseAndValidateTeamBundle, redactBundleSecrets, scanBundleSecrets } from './teamBundleSchema';
import { TeamBundleExportTab, type TeamBundleImportResult, TeamBundleImportTab } from './TeamBundleTabViews';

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
  const [importResult, setImportResult] = useState<TeamBundleImportResult | null>(null);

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
        if (b.ok === false) { setImportError(String(b.error || pick('导入失败', 'Import failed'))); return; }
        const res: TeamBundleImportResult = {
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

  const readyEngines = useMemo(() => getHostEngineList(host).filter((e) => isEngineReady(host, e.engine)), [host]);
  const exportBundle = useMemo(() => {
    const raw = buildSanitizedTeamBundle({
      bundleName, description, workspaceRules, includeRules,
      agents: agents.filter((a) => selectedAgentIds.includes(a.id)),
      groups: groups.filter((g) => selectedGroupIds.includes(g.id)),
    });
    return redactedOnce ? redactBundleSecrets(raw) : raw;
  }, [bundleName, description, agents, selectedAgentIds, groups, selectedGroupIds, workspaceRules, includeRules, redactedOnce]);

  const secretFindings = useMemo(() => scanBundleSecrets(exportBundle), [exportBundle]);
  const exportJsonText = useMemo(() => JSON.stringify(exportBundle, null, 2), [exportBundle]);
  const validation = useMemo(() => parseAndValidateTeamBundle(importJson), [importJson]);

  const handleCopyJson = async () => {
    if (!(await copyTextWithFallback(exportJsonText))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
    onFlash?.(pick('已复制脱敏班底 JSON，可直接发给队友导入', 'Sanitized team bundle copied'));
  };

  const handleDownloadJson = () => {
    const url = URL.createObjectURL(new Blob([exportJsonText], { type: 'application/json;charset=utf-8' }));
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
      workspaceId, ...(targetEngine ? { targetEngine: toBackendEngineId(targetEngine) } : {}), bundle: validation.bundle,
    });
    if (!sent) { setImporting(false); setImportError(pick('主机离线，无法导入班底', 'Host offline')); }
  };

  if (!open) return null;

  const toggleId = (setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) =>
    setter((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const modalNode = (
    <div data-testid="team-bundle-modal" onMouseDown={(e) => { if (e.target === e.currentTarget && !importing) onClose(); }} className="fixed inset-0 z-[74] flex items-center justify-center bg-black/35 p-3 backdrop-blur-md sm:p-5">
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
          <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]"><X size={15} /></button>
        </div>
        <div className="shrink-0 border-b border-[var(--sep)] px-5 py-2">
          <div className="inline-flex rounded-full bg-[var(--fill)] p-0.5 text-xs font-semibold">
            <button type="button" data-testid="bundle-tab-export" onClick={() => setTab('export')} className={`rounded-full px-3.5 py-1 ${tab === 'export' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}>{pick('导出分享包', 'Export Bundle')}</button>
            <button type="button" data-testid="bundle-tab-import" onClick={() => setTab('import')} className={`rounded-full px-3.5 py-1 ${tab === 'import' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}>{pick('导入班底', 'Import Bundle')}</button>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          {tab === 'export' ? (
            <TeamBundleExportTab bundleName={bundleName} onChangeBundleName={setBundleName} description={description} onChangeDescription={setDescription} agents={agents} selectedAgentIds={selectedAgentIds} onToggleAgent={(id) => toggleId(setSelectedAgentIds, id)} groups={groups} selectedGroupIds={selectedGroupIds} onToggleGroup={(id) => toggleId(setSelectedGroupIds, id)} includeRules={includeRules} onChangeIncludeRules={setIncludeRules} secretFindings={secretFindings} onRedact={() => setRedactedOnce(true)} exportAgentCount={exportBundle.agents.length} copied={copied} onCopyJson={handleCopyJson} onDownloadJson={handleDownloadJson} />
          ) : (
            <TeamBundleImportTab importJson={importJson} onChangeImportJson={setImportJson} onFileUpload={handleFileUpload} validation={validation} workspaceName={workspaceName} readyEngines={readyEngines} targetEngine={targetEngine} onChangeTargetEngine={setTargetEngine} importError={importError} importResult={importResult} importing={importing} hostOnline={hostOnline} onImport={handleImport} />
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
