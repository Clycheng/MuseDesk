import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, CheckCircle2, Layers, Loader2, Search, Share2, Sparkles, UserPlus, Users, X } from 'lucide-react';
import { getCuratedEmployeeCopy } from '@musedesk/core';
import { isSharedScopeMemberHost } from '@/features/team/teamApi';
import type { TeamBundle } from '@/features/workspace/teamBundleSchema';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Thread, WsEnvelope } from '@/types/musedesk';
import {
  buildHubEmployeeBundle,
  buildHubRecipeBundle,
  CURATED_EMPLOYEE_CATEGORIES,
  CURATED_EMPLOYEES,
  type CuratedEmployee,
  type CuratedEmployeeCategory,
  getMissingOfficialSkills,
  HUB_SQUAD_RECIPES,
} from './hubCatalog';
import { HubShareImportPanel } from './HubShareImportPanel';

export type HubTabKey = 'employees' | 'squads' | 'share';

export interface HubModalProps {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  hostOnline: boolean;
  workspaceId: string;
  workspaceName: string;
  workspaceColor?: string;
  agents: Agent[];
  groups: Thread[];
  initialTab?: HubTabKey;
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
    return (
      c.name.toLowerCase().includes(q) ||
      c.role.toLowerCase().includes(q) ||
      c.summary.toLowerCase().includes(q) ||
      emp.skillRefs.some((r) => r.id.toLowerCase().includes(q))
    );
  });
}

export function dispatchHubBundleImport(params: {
  host: Host | null | undefined;
  hostOnline: boolean;
  workspaceId: string;
  bundle: TeamBundle;
  importingKey: string | null;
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
  const [importResult, setImportResult] = useState<{ label: string; createdAgentIds: string[]; createdGroupIds: string[]; warnings: string[] } | null>(null);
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
      setRedactedOnce(false);
      setImportText('');
      setImportError(null);
      setImportResult(null);
      setImportingKey(null);
      importingRef.current = false;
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
    pendingLabelRef.current = label;
    importingRef.current = true;
    setImportingKey(actionKey);
    setImportError(null);
    setImportResult(null);
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => {
      importingRef.current = false;
      setImportingKey(null);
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
          ] as const).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                data-testid={`hub-tab-${t.key}`}
                onClick={() => setTab(t.key)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${tab === t.key ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
              >
                <Icon size={13} />{t.label}
              </button>
            );
          })}
        </div>

        {(importError || importResult) && (
          <div className="border-b border-[var(--sep)] px-5 py-2.5">
            {importError && <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">{importError}</div>}
            {importResult && (
              <div data-testid="hub-import-success" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 size={14} />
                    {pick(`「${importResult.label}」已导入到「${workspaceName}」（新增 ${importResult.createdAgentIds.length} 位员工、${importResult.createdGroupIds.length} 个群聊）`, `Imported "${importResult.label}" into ${workspaceName} (${importResult.createdAgentIds.length} agents, ${importResult.createdGroupIds.length} squads)`)}
                  </span>
                  <button type="button" onClick={onClose} className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">{pick('去侧栏查看', 'Open Workspace')}</button>
                </div>
                {importResult.warnings.length > 0 && (
                  <div className="mt-1 space-y-0.5 text-[11px] text-amber-700 dark:text-amber-300">{importResult.warnings.map((w) => <div key={w}>• {w}</div>)}</div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'employees' && (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {CURATED_EMPLOYEE_CATEGORIES.map((c) => (
                    <button key={c.key} type="button" data-testid={`hub-cat-${c.key}`} onClick={() => setCategory(c.key)} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${category === c.key ? 'bg-[var(--ink)] text-[var(--surface-solid)]' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                      {locale === 'zh-CN' ? c.labelZh : c.labelEn}
                    </button>
                  ))}
                </div>
                <div className="relative min-w-[180px] flex-1 sm:max-w-[240px]">
                  <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-2)]" />
                  <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={pick('搜索角色、岗位或技能...', 'Search role or skill...')} className="w-full rounded-full border border-[var(--sep)] bg-[var(--fill)] py-1.5 pr-3 pl-8 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none" />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {filteredEmployees.map((emp) => {
                  const copy = getCuratedEmployeeCopy(emp, locale);
                  const skillIds = emp.skillRefs.map((r) => r.id);
                  const missing = new Set(getMissingOfficialSkills(skillIds, installedOfficialSkills));
                  return (
                    <div key={emp.presetId} data-testid={`hub-emp-card-${emp.presetId}`} className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/35 p-3.5">
                      <div className="space-y-1.5">
                        <div><span className="text-xs font-bold text-[var(--ink)]">{copy.name}</span><span className="ml-2 text-[11px] font-medium text-[var(--ink-2)]">{copy.role}</span></div>
                        <p className="text-[11px] leading-relaxed text-[var(--ink-2)]">{copy.summary}</p>
                        <div className="text-[10px] text-[var(--ink-2)]">• {copy.redLines[0]}</div>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {skillIds.map((sk) => (
                            <span key={sk} className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${missing.has(sk) ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
                              {sk}{missing.has(sk) ? pick('（本机未装）', ' (syncable)') : ''}
                            </span>
                          ))}
                        </div>
                      </div>
                      <button type="button" data-testid={`hub-hire-${emp.presetId}`} disabled={!hostOnline || importingKey !== null} onClick={() => triggerImport(buildHubEmployeeBundle(emp, locale), emp.presetId, copy.name)} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
                        {importingKey === emp.presetId ? <Loader2 size={13} className="animate-spin" /> : <UserPlus size={13} />}
                        {pick('1 键雇佣到当前空间', 'Hire to Workspace')}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'squads' && (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {HUB_SQUAD_RECIPES.map((recipe) => {
                const isZh = locale === 'zh-CN';
                const missing = new Set(getMissingOfficialSkills(recipe.skillIds, installedOfficialSkills));
                return (
                  <div key={recipe.recipeId} data-testid={`hub-squad-card-${recipe.recipeId}`} className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/35 p-4">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-bold text-[var(--ink)]">{isZh ? recipe.nameZh : recipe.nameEn}</div>
                        <span className="shrink-0 rounded-full bg-[var(--accent)]/12 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">{isZh ? recipe.badgeZh : recipe.badgeEn}</span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-[var(--ink-2)]">{isZh ? recipe.descZh : recipe.descEn}</p>
                      <div className="flex flex-wrap items-center gap-1 text-[11px] text-[var(--ink)]">
                        <Users size={12} className="text-[var(--ink-2)]" />
                        {recipe.steps.map((st, idx) => {
                          const mem = recipe.members.find((m) => m.localRef === st.memberRef);
                          return (
                            <span key={`${recipe.recipeId}-${idx}`} className="inline-flex items-center gap-1">
                              {idx > 0 && <ArrowRight size={10} className="text-[var(--ink-2)]" />}
                              <span className="rounded-md bg-[var(--surface-solid)] px-1.5 py-0.5 text-[10px] font-semibold">{mem ? (isZh ? mem.nameZh : mem.nameEn) : st.memberRef}</span>
                            </span>
                          );
                        })}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {recipe.skillIds.map((sk) => (
                          <span key={sk} className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${missing.has(sk) ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
                            {sk}{missing.has(sk) ? pick('（本机未装，不影响雇佣）', ' (not installed)') : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                    <button type="button" data-testid={`hub-deploy-squad-${recipe.recipeId}`} disabled={!hostOnline || importingKey !== null} onClick={() => triggerImport(buildHubRecipeBundle(recipe, locale), recipe.recipeId, isZh ? recipe.nameZh : recipe.nameEn)} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
                      {importingKey === recipe.recipeId ? <Loader2 size={13} className="animate-spin" /> : <Layers size={13} />}
                      {pick(`1 键组建到当前空间（${recipe.members.length} 人）`, `Create Squad (${recipe.members.length})`)}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'share' && (
            <HubShareImportPanel
              workspaceName={workspaceName} hostOnline={hostOnline} agents={agents} groups={groups}
              installedOfficialSkills={installedOfficialSkills} importing={importingKey !== null}
              selectedAgentIds={selectedAgentIds} selectedGroupIds={selectedGroupIds}
              redactedOnce={redactedOnce} importText={importText}
              onToggleAgent={handleToggleAgent} onToggleGroup={handleToggleGroup}
              onRedactOnce={() => setRedactedOnce(true)} onImportTextChange={setImportText}
              onImportBundle={(bundle, key) => triggerImport(bundle, key, bundle.bundleName)}
            />
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
