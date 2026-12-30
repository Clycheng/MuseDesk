import { useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, Sparkles, Wrench, X } from 'lucide-react';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import { CURATED_EMPLOYEE_CATEGORIES, getCuratedEmployeeCopy, type CuratedEmployee } from '@/lib/curatedEmployees';
import { useT } from '@/lib/i18n';

export interface TalentPresetDetailViewProps {
  preset: CuratedEmployee;
  variant: 'embedded' | 'modal';
  prereqReady: boolean;
  prereqBanner: ReactNode;
  resolveSkillTitle: (id: string) => string;
  onBack: () => void;
  onCloseModal: () => void;
  onSpecialize: () => void;
  onHireDirect: (preset: CuratedEmployee) => void;
}

export function TalentPresetDetailView({
  preset,
  variant,
  prereqReady,
  prereqBanner,
  resolveSkillTitle,
  onBack,
  onCloseModal,
  onSpecialize,
  onHireDirect,
}: TalentPresetDetailViewProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const [instructionsExpanded, setInstructionsExpanded] = useState(false);

  const copy = getCuratedEmployeeCopy(preset, locale);
  const catMeta = CURATED_EMPLOYEE_CATEGORIES.find((c) => c.key === preset.category);

  return (
    <div data-testid="preset-detail-view" className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
        >
          <ArrowLeft size={13} />
          <span>{pick('返回寻人桌面', 'Back to Talent Studio')}</span>
        </button>
        {variant === 'modal' && (
          <button
            type="button"
            onClick={onCloseModal}
            aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {prereqBanner}

      <div className="flex items-start gap-4">
        <AgentAvatar name={copy.name} grad={preset.grad} size={60} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-[var(--ink)]">{copy.name}</h2>
            <AIBadge />
            <span className="rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-2)]">
              {copy.role} · {catMeta ? (isZh ? catMeta.labelZh : catMeta.labelEn) : ''}
            </span>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-2)]">{copy.summary}</p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {copy.strengths.map((st) => (
              <span key={st} className="rounded-full bg-[var(--fill-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink)]">
                {st}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-4">
        <div className="mb-2.5 text-xs font-bold text-[var(--ink)]">{pick('TA 的 3 条工作红线', '3 Core Rules')}</div>
        <div className="space-y-2">
          {copy.redLines.map((rule, idx) => (
            <div key={idx} className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--ink)]">
              <span className="inline-flex h-5 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] font-mono text-[11px] font-bold text-[var(--accent)] dark:text-[#93c5fd]">
                0{idx + 1}
              </span>
              <span>{rule}</span>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 text-xs font-bold text-[var(--ink-2)]">{pick('已装配专业技能', 'Equipped Skills')}</div>
        <div className="flex flex-wrap gap-2">
          {preset.skillRefs.map((ref) => (
            <span
              key={ref.id}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)] dark:text-[#60a5fa]"
            >
              <Sparkles size={12} />
              <span>{resolveSkillTitle(ref.id)}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--ink-2)]">{pick('核心工作规程预览', 'Working Guidelines Preview')}</span>
          <button
            type="button"
            onClick={() => setInstructionsExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
          >
            <span>{instructionsExpanded ? pick('收起', 'Collapse') : pick('展开全文', 'Show more')}</span>
            <ChevronDown size={13} className={`transition-transform ${instructionsExpanded ? 'rotate-180' : ''}`} />
          </button>
        </div>
        <p className={`text-xs break-words whitespace-pre-wrap text-[var(--ink-2)] ${instructionsExpanded ? 'leading-[1.65]' : 'line-clamp-3 leading-relaxed'}`}>
          {copy.instructions}
        </p>
      </div>

      <div>
        <div className="mb-2 text-xs font-bold text-[var(--ink-2)]">{pick('上岗后你可以这样派活', 'Try Assigning These')}</div>
        <ul className="space-y-1.5">
          {copy.examplePrompts.map((ex, i) => (
            <li key={i} className="rounded-xl bg-[var(--fill-2)] px-3.5 py-2 text-xs leading-relaxed text-[var(--ink)]">
              {ex}
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-col gap-2.5 border-t border-[var(--sep)] pt-4 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          data-testid="preset-specialize-btn"
          disabled={!prereqReady}
          onClick={onSpecialize}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Wrench size={14} />
          <span>{pick('按我的业务特训（10–15s）', 'Customize for My Work (10–15s)')}</span>
        </button>
        <button
          type="button"
          data-testid="preset-hire-now"
          disabled={!prereqReady}
          onClick={() => onHireDirect(preset)}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
        >
          <Sparkles size={14} />
          <span>{pick('立即上岗（3–5s）', 'Start Working (3–5s)')}</span>
        </button>
      </div>
    </div>
  );
}
