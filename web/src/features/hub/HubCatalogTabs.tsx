import { ArrowRight, CheckCircle2, Layers, Loader2, Search, UserPlus, Users } from 'lucide-react';
import { getCuratedEmployeeCopy } from '@musedesk/core';
import type { TeamBundle } from '@/features/workspace/teamBundleSchema';
import { useT } from '@/lib/i18n';
import { buildHubEmployeeBundle, buildHubRecipeBundle, CURATED_EMPLOYEE_CATEGORIES, type CuratedEmployee, type CuratedEmployeeCategory, getMissingOfficialSkills, HUB_SQUAD_RECIPES } from './hubCatalog';

export interface HubImportResultSummary {
  label: string; createdAgentIds: string[]; createdGroupIds: string[]; warnings: string[];
}

export function isHubImportActionDisabled(hostOnline: boolean, importingKey: string | null): boolean {
  return !hostOnline || importingKey !== null;
}

export function HubImportStatusBanner({
  importError, importResult, workspaceName, onClose,
}: {
  importError: string | null;
  importResult: HubImportResultSummary | null;
  workspaceName: string;
  onClose: () => void;
}) {
  const { pick } = useT();
  if (!importError && !importResult) return null;

  return (
    <div className="border-b border-[var(--sep)] px-5 py-2.5">
      {importError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
          {importError}
        </div>
      )}
      {importResult && (
        <div data-testid="hub-import-success" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 size={14} />
              {pick(
                `「${importResult.label}」已导入到「${workspaceName}」（新增 ${importResult.createdAgentIds.length} 位员工、${importResult.createdGroupIds.length} 个群聊）`,
                `Imported "${importResult.label}" into ${workspaceName} (${importResult.createdAgentIds.length} agents, ${importResult.createdGroupIds.length} squads)`,
              )}
            </span>
            <button type="button" onClick={onClose} className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">
              {pick('去侧栏查看', 'Open Workspace')}
            </button>
          </div>
          {importResult.warnings.length > 0 && (
            <div className="mt-1 space-y-0.5 text-[11px] text-amber-700 dark:text-amber-300">
              {importResult.warnings.map((w) => <div key={w}>• {w}</div>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function HubEmployeesTab({
  category, searchQuery, filteredEmployees, installedOfficialSkills, hostOnline, importingKey,
  onCategoryChange, onSearchChange, onTriggerImport,
}: {
  category: 'all' | CuratedEmployeeCategory; searchQuery: string; filteredEmployees: CuratedEmployee[];
  installedOfficialSkills: Set<string> | null; hostOnline: boolean; importingKey: string | null;
  onCategoryChange: (next: 'all' | CuratedEmployeeCategory) => void; onSearchChange: (val: string) => void;
  onTriggerImport: (bundle: TeamBundle, actionKey: string, label: string) => void;
}) {
  const { locale, pick } = useT();
  const disabled = isHubImportActionDisabled(hostOnline, importingKey);

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {CURATED_EMPLOYEE_CATEGORIES.map((c) => (
            <button key={c.key} type="button" data-testid={`hub-cat-${c.key}`} onClick={() => onCategoryChange(c.key)} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${category === c.key ? 'bg-[var(--ink)] text-[var(--surface-solid)]' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
              {locale === 'zh-CN' ? c.labelZh : c.labelEn}
            </button>
          ))}
        </div>
        <div className="relative min-w-[180px] flex-1 sm:max-w-[240px]">
          <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-2)]" />
          <input type="text" value={searchQuery} onChange={(e) => onSearchChange(e.target.value)} placeholder={pick('搜索角色、岗位或技能...', 'Search role or skill...')} className="w-full rounded-full border border-[var(--sep)] bg-[var(--fill)] py-1.5 pr-3 pl-8 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none" />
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
              <button type="button" data-testid={`hub-hire-${emp.presetId}`} disabled={disabled} onClick={() => onTriggerImport(buildHubEmployeeBundle(emp, locale), emp.presetId, copy.name)} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
                {importingKey === emp.presetId ? <Loader2 size={13} className="animate-spin" /> : <UserPlus size={13} />}
                {pick('1 键雇佣到当前空间', 'Hire to Workspace')}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HubSquadsTab({
  installedOfficialSkills, hostOnline, importingKey, onTriggerImport,
}: {
  installedOfficialSkills: Set<string> | null;
  hostOnline: boolean;
  importingKey: string | null;
  onTriggerImport: (bundle: TeamBundle, actionKey: string, label: string) => void;
}) {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const disabled = isHubImportActionDisabled(hostOnline, importingKey);

  return (
    <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
      {HUB_SQUAD_RECIPES.map((recipe) => {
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
            <button type="button" data-testid={`hub-deploy-squad-${recipe.recipeId}`} disabled={disabled} onClick={() => onTriggerImport(buildHubRecipeBundle(recipe, locale), recipe.recipeId, isZh ? recipe.nameZh : recipe.nameEn)} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
              {importingKey === recipe.recipeId ? <Loader2 size={13} className="animate-spin" /> : <Layers size={13} />}
              {pick(`1 键组建到当前空间（${recipe.members.length} 人）`, `Create Squad (${recipe.members.length})`)}
            </button>
          </div>
        );
      })}
    </div>
  );
}
