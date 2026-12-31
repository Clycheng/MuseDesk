import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Layers, Share2, Sparkles, UserPlus, X } from 'lucide-react';
import { getCuratedEmployeeCopy } from '@musedesk/core';
import { isSharedScopeMemberHost } from '@/features/team/teamApi';
import type { TeamBundle } from '@/features/workspace/teamBundleSchema';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Thread, WsEnvelope } from '@/types/musedesk';
import { CURATED_EMPLOYEES, type CuratedEmployee, type CuratedEmployeeCategory, HUB_SQUAD_RECIPES } from './hubCatalog';
import { HubEmployeesTab, type HubImportResultSummary, HubImportStatusBanner, HubSquadsTab } from './HubCatalogTabs';
import { HubShareImportPanel } from './HubShareImportPanel';

export type HubTabKey = 'employees' | 'squads' | 'share';

export interface HubModalProps {
  open: boolean; onClose: () => void; host: Host | null; hostOnline: boolean;
  workspaceId: string; workspaceName: string; workspaceColor?: string;
  agents: Agent[]; groups: Thread[]; initialTab?: HubTabKey;
}

export function canOpenHubForHost(host: Host | null | undefined): boolean {
  return Boolean(host) && !isSharedScopeMemberHost(host);
}

export function filterHubEmployees(category: 'all' | CuratedEmployeeCategory, query: string, locale: string): CuratedEmployee[] {
  const q = query.trim().toLowerCase();
  return CURATED_EMPLOYEES.filter((emp) => {
    if (category !== 'all' && emp.category !== category) return false;
    if (!q) return true;
    const c = getCuratedEmployeeCopy(emp, locale);
    return c.name.toLowerCase().includes(q) || c.role.toLowerCase().includes(q)
      || c.summary.toLowerCase().includes(q) || emp.skillRefs.some((r) => r.id.toLowerCase().includes(q));
  });
}

export function dispatchHubBundleImport(params: {
  host: Host | null | undefined; hostOnline: boolean; workspaceId: string; bundle: TeamBundle; importingKey: string | null;
}): boolean {
  if (!canOpenHubForHost(params.host) || !params.hostOnline || params.importingKey !== null) return false;
  return hostWS.send('team.bundle.import', '', '', { workspaceId: params.workspaceId, bundle: params.bundle });
}

export function HubModal({
  open, onClose, host, hostOnline, workspaceId, workspaceName, workspaceColor = '#0071e3', agents, groups, initialTab = 'employees',
}: HubModalProps) {
  const { locale, pick } = useT();
  const storeSkills = useWorkspaceStore((s) => s.skills);
  const [tab, setTab] = useState<HubTabKey>(initialTab);
  const [category, setCategory] = useState<'all' | CuratedEmployeeCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<HubImportResultSummary | null>(null);
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>(() => agents.map((a) => a.id));
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>(() => groups.map((g) => g.id));
  const [redactedOnce, setRedactedOnce] = useState(false);
  const [importText, setImportText] = useState('');

  const prevOpenRef = useRef(false);
  const prevWsIdRef = useRef<string | null>(null);
  const pendingLabelRef = useRef('');
  const importingRef = useRef(false);
  const timeoutRef = useRef<number | null>(null);
  const latestScopeRef = useRef({ agents, groups });
  latestScopeRef.current = { agents, groups };

  useEffect(() => {
    if (open && (!prevOpenRef.current || prevWsIdRef.current !== workspaceId)) {
      setSelectedAgentIds(latestScopeRef.current.agents.map((a) => a.id));
      setSelectedGroupIds(latestScopeRef.current.groups.map((g) => g.id));
      setRedactedOnce(false); setImportText(''); setImportError(null); setImportResult(null);
      setImportingKey(null); importingRef.current = false;
    }
    prevOpenRef.current = open;
    prevWsIdRef.current = open ? workspaceId : null;
  }, [open, workspaceId]);

  useEffect(() => {
    if (!open || !canOpenHubForHost(host)) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (env?.type !== 'team.bundle.import.result' || !importingRef.current) return;
      importingRef.current = false;
      if (timeoutRef.current) { window.clearTimeout(timeoutRef.current); timeoutRef.current = null; }
      setImportingKey(null);
      const b = (env.body || {}) as Record<string, unknown>;
      if (b.ok === false) { setImportError(String(b.error || pick('导入失败', 'Import failed'))); return; }
      setImportError(null);
      setImportResult({
        label: pendingLabelRef.current || pick('配置包', 'Bundle'),
        createdAgentIds: Array.isArray(b.createdAgentIds) ? (b.createdAgentIds as string[]) : [],
        createdGroupIds: Array.isArray(b.createdGroupIds) ? (b.createdGroupIds as string[]) : [],
        warnings: Array.isArray(b.warnings) ? (b.warnings as string[]) : [],
      });
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => {
      window.removeEventListener('musedesk:ws-envelope', onEnv);
      if (timeoutRef.current) { window.clearTimeout(timeoutRef.current); timeoutRef.current = null; }
    };
  }, [open, host, pick]);

  const installedOfficialSkills = useMemo(() => {
    const names = storeSkills.filter((s) => s.source === 'official').map((s) => s.name.trim().toLowerCase()).filter(Boolean);
    return names.length > 0 ? new Set(names) : null;
  }, [storeSkills]);
  const filteredEmployees = useMemo(() => filterHubEmployees(category, searchQuery, locale), [category, searchQuery, locale]);

  if (!open || !canOpenHubForHost(host)) return null;

  const triggerImport = (bundle: TeamBundle, actionKey: string, label: string) => {
    if (!dispatchHubBundleImport({ host, hostOnline, workspaceId, bundle, importingKey })) return;
    pendingLabelRef.current = label; importingRef.current = true;
    setImportingKey(actionKey); setImportError(null); setImportResult(null);
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => {
      importingRef.current = false; setImportingKey(null);
      setImportError(pick('导入请求超时，请检查本机节点连接状态', 'Import timed out; check node connection'));
    }, 20_000);
  };

  const handleToggleAgent = (agentId: string) => {
    setRedactedOnce(false);
    setSelectedAgentIds((prev) => (prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId]));
  };
  const handleToggleGroup = (group: Thread) => {
    setRedactedOnce(false);
    const adding = !selectedGroupIds.includes(group.id);
    setSelectedGroupIds((prev) => (adding ? [...prev, group.id] : prev.filter((id) => id !== group.id)));
    if (adding && group.members?.length) setSelectedAgentIds((prev) => [...new Set([...prev, ...group.members])]);
  };

  const modalNode = (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-3 backdrop-blur-xs" data-testid="hub-modal">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--sep)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]"><Sparkles size={16} /></span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-[var(--ink)]">{pick('MuseDesk Hub 广场', 'MuseDesk Hub')}</h2>
                <span data-testid="hub-target-workspace" className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspaceColor }} />
                  {pick('目标空间：', 'Target: ')}{workspaceName}
                </span>
              </div>
              <p className="text-[11px] text-[var(--ink-2)]">{pick('1 键雇佣精选 AI 员工、组建专家协作群，或通过脱敏分享码跨团队复用', 'Hire curated AI employees, launch expert squads, or exchange sanitized share codes')}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]"><X size={16} /></button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--sep)] px-5 py-2.5">
          {([
            { key: 'employees', label: pick(`精选名片 (${CURATED_EMPLOYEES.length})`, `Employees (${CURATED_EMPLOYEES.length})`), icon: UserPlus },
            { key: 'squads', label: pick(`专家群配方 (${HUB_SQUAD_RECIPES.length})`, `Squad Recipes (${HUB_SQUAD_RECIPES.length})`), icon: Layers },
            { key: 'share', label: pick('分享码 / 导入', 'Share / Import'), icon: Share2 },
          ] as const).map(({ key, label, icon: Icon }) => (
            <button key={key} type="button" data-testid={`hub-tab-${key}`} onClick={() => setTab(key)} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${tab === key ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
              <Icon size={13} />{label}
            </button>
          ))}
        </div>

        <HubImportStatusBanner importError={importError} importResult={importResult} workspaceName={workspaceName} onClose={onClose} />

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'employees' && (
            <HubEmployeesTab category={category} searchQuery={searchQuery} filteredEmployees={filteredEmployees} installedOfficialSkills={installedOfficialSkills} hostOnline={hostOnline} importingKey={importingKey} onCategoryChange={setCategory} onSearchChange={setSearchQuery} onTriggerImport={triggerImport} />
          )}
          {tab === 'squads' && (
            <HubSquadsTab installedOfficialSkills={installedOfficialSkills} hostOnline={hostOnline} importingKey={importingKey} onTriggerImport={triggerImport} />
          )}
          {tab === 'share' && (
            <HubShareImportPanel workspaceName={workspaceName} hostOnline={hostOnline} agents={agents} groups={groups} installedOfficialSkills={installedOfficialSkills} importing={importingKey !== null} selectedAgentIds={selectedAgentIds} selectedGroupIds={selectedGroupIds} redactedOnce={redactedOnce} importText={importText} onToggleAgent={handleToggleAgent} onToggleGroup={handleToggleGroup} onRedactOnce={() => setRedactedOnce(true)} onImportTextChange={setImportText} onImportBundle={(bundle, key) => triggerImport(bundle, key, bundle.bundleName)} />
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
