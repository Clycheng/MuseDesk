import type { ReactNode } from 'react';
import { ChevronRight, Sparkles, X } from 'lucide-react';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import {
  CURATED_EMPLOYEE_CATEGORIES,
  CURATED_EMPLOYEES,
  getCuratedEmployeeCopy,
  type CuratedEmployee,
  type CuratedEmployeeCategory,
} from '@/lib/curatedEmployees';
import type { GenesisPendingFile } from '@/lib/genesisDraft';
import { useT } from '@/lib/i18n';
import { TalentGenesisBox } from './TalentGenesisBox';

export interface TalentHomeViewProps {
  variant: 'embedded' | 'modal';
  prereqReady: boolean;
  prompt: string;
  restoredHint: boolean;
  files: GenesisPendingFile[];
  fileError: string;
  category: 'all' | CuratedEmployeeCategory;
  visiblePresets: CuratedEmployee[];
  hiredPresetIds: Set<string>;
  prereqBanner: ReactNode;
  recoveryBanner: ReactNode;
  resolveSkillTitle: (id: string) => string;
  onChangePrompt: (val: string) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveFile: (fileId: string) => void;
  onClearGenesisInput: () => void;
  onStartCreateGenesis: () => void;
  onOpenImportCode: () => void;
  onChangeCategory: (cat: 'all' | CuratedEmployeeCategory) => void;
  onSelectPreset: (emp: CuratedEmployee) => void;
  onOpenManualCreate: () => void;
  onCloseModal: () => void;
}

export function TalentHomeView({
  variant,
  prereqReady,
  prompt,
  restoredHint,
  files,
  fileError,
  category,
  visiblePresets,
  hiredPresetIds,
  prereqBanner,
  recoveryBanner,
  resolveSkillTitle,
  onChangePrompt,
  onAddFiles,
  onRemoveFile,
  onClearGenesisInput,
  onStartCreateGenesis,
  onOpenImportCode,
  onChangeCategory,
  onSelectPreset,
  onOpenManualCreate,
  onCloseModal,
}: TalentHomeViewProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const isFocusingGenesis = prompt.trim().length > 0 || files.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[22px] font-bold tracking-tight text-[var(--ink)] sm:text-[24px]">
            {variant === 'embedded' ? pick('组建你的 AI 团队', 'Build Your AI Team') : pick('雇佣 AI 员工', 'Hire AI Employee')}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--ink-2)]">
            {pick('说清岗位或喂入资料现场创生，也可以直接聘用官方精选，上岗就能派活。', 'Describe a role or drop in files to craft one locally, or hire a curated specialist right away.')}
          </p>
        </div>
        {variant === 'modal' && (
          <button
            type="button"
            onClick={onCloseModal}
            aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {prereqBanner}
      {recoveryBanner}

      <TalentGenesisBox
        prereqReady={prereqReady}
        prompt={prompt}
        restoredHint={restoredHint}
        files={files}
        fileError={fileError}
        onChangePrompt={onChangePrompt}
        onAddFiles={onAddFiles}
        onRemoveFile={onRemoveFile}
        onClearGenesisInput={onClearGenesisInput}
        onStartCreateGenesis={onStartCreateGenesis}
        onOpenImportCode={onOpenImportCode}
      />

      <div
        data-testid="talent-presets-section"
        className={`transition-all duration-300 ${isFocusingGenesis ? 'scale-[0.992] opacity-55 hover:opacity-95' : 'scale-100 opacity-100'}`}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--ink)]">{pick('官方精选 · 随时上岗', 'Official Curated · Ready Now')}</h3>
          <div data-testid="talent-category-tabs" role="tablist" className="flex flex-wrap items-center gap-1.5">
            {CURATED_EMPLOYEE_CATEGORIES.map((cat) => {
              const active = category === cat.key;
              const count = cat.key === 'all' ? CURATED_EMPLOYEES.length : CURATED_EMPLOYEES.filter((e) => e.category === cat.key).length;
              return (
                <button
                  key={cat.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-category={cat.key}
                  onClick={() => onChangeCategory(cat.key)}
                  className={`inline-flex h-7.5 items-center gap-1 rounded-full px-3 text-xs font-medium transition ${
                    active ? 'bg-[var(--accent)] text-white shadow-xs dark:bg-[#0068d6]' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
                  }`}
                >
                  <span>{isZh ? cat.labelZh : cat.labelEn}</span>
                  <span className="opacity-80">({count})</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {visiblePresets.map((emp) => {
            const copy = getCuratedEmployeeCopy(emp, locale);
            const hired = hiredPresetIds.has(emp.presetId);
            return (
              <button
                key={emp.presetId}
                type="button"
                data-testid="talent-preset-card"
                data-preset-id={emp.presetId}
                onClick={() => onSelectPreset(emp)}
                className="group flex flex-col rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-4 text-left shadow-xs transition hover:border-[var(--accent)]/40 hover:shadow-md"
              >
                <div className="flex items-start gap-3">
                  <AgentAvatar name={copy.name} grad={emp.grad} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[15px] font-bold text-[var(--ink)]">{copy.name}</span>
                        <AIBadge />
                      </div>
                      {hired && (
                        <span className="shrink-0 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-[#065f46] dark:text-[#6ee7b7]">
                          {pick('已入职', 'Hired')}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs font-medium text-[var(--ink-2)]">{copy.role}</div>
                  </div>
                </div>
                <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-[var(--ink-2)]">{copy.summary}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {emp.skillRefs.map((ref) => (
                    <span key={ref.id} className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] dark:text-[#60a5fa]">
                      <Sparkles size={10} className="shrink-0" />
                      <span className="truncate">{resolveSkillTitle(ref.id)}</span>
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)]/70 pt-4 text-xs text-[var(--ink-3)]">
        <span>{pick('想自己填写表单快速建人？', 'Prefer filling out the manual form directly?')}</span>
        <button type="button" data-testid="talent-manual-fallback" onClick={onOpenManualCreate} className="inline-flex items-center gap-1 font-semibold text-[var(--ink-2)] transition hover:text-[var(--ink)]">
          <span>{pick('直接手动配置', 'Manual Setup')}</span>
          <ChevronRight size={13} />
        </button>
      </div>
    </div>
  );
}
