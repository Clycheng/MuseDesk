import { Check, ChevronDown, ChevronUp, Loader2, ShieldCheck, Sparkles } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { GRADS } from '@/lib/constants';
import { getOfficialSkillLabel, type ShareableEmployeePayload } from '@/lib/employeeShare';
import { useT } from '@/lib/i18n';

export function toggleSkillSelection(prev: string[], skillId: string): string[] {
  return prev.includes(skillId) ? prev.filter((x) => x !== skillId) : [...prev, skillId];
}

export interface TalentImportReviewCardProps {
  payload: ShareableEmployeePayload;
  skippedCount: number;
  prereqReady: boolean;
  importName: string;
  importRole: string;
  importGrad: number;
  importSelectedSkills: string[];
  importInstructionsOpen: boolean;
  importWasRenamed: boolean;
  importingHire: boolean;
  onChangeName: (name: string) => void;
  onChangeRole: (role: string) => void;
  onChangeGrad: (grad: number) => void;
  onToggleSkill: (skillId: string) => void;
  onToggleInstructions: () => void;
  onResetCode: () => void;
  onConfirmHire: () => void;
}

export function TalentImportReviewCard({
  payload, skippedCount, prereqReady, importName, importRole, importGrad, importSelectedSkills,
  importInstructionsOpen, importWasRenamed, importingHire, onChangeName, onChangeRole, onChangeGrad,
  onToggleSkill, onToggleInstructions, onResetCode, onConfirmHire,
}: TalentImportReviewCardProps) {
  const { pick, locale } = useT();

  return (
    <div data-testid="import-review-card" className="space-y-4 rounded-[24px] border border-[var(--sep)] bg-[var(--surface-solid)] p-4 shadow-sm sm:p-5">
      <div className="space-y-1.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs dark:bg-emerald-500/15">
        <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
          <ShieldCheck size={15} className="shrink-0" />
          <span>{pick('来自好友分享口令 · 已通过白名单与零脚本安全校验', "From friend's share code · Passed whitelist & zero-script check")}</span>
        </div>
        {skippedCount > 0 && (
          <div className="pl-6 text-[11.5px] text-emerald-800/85 dark:text-emerald-300/85">
            {pick(`已自动跳过 ${skippedCount} 项非官方能力，仅保留内置安全技能`, `Skipped ${skippedCount} non-official items; keeping built-in skills only`)}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="flex flex-col items-center gap-2">
          <AgentAvatar name={importName || payload.name} grad={importGrad} size={56} />
          <div className="flex items-center gap-1.5">
            {GRADS.map(([c0, c1], gIdx) => (
              <button
                key={gIdx}
                type="button"
                onClick={() => onChangeGrad(gIdx)}
                aria-label={`Color ${gIdx + 1}`}
                style={{ background: `linear-gradient(135deg, ${c0}, ${c1})` }}
                className={`h-4.5 w-4.5 cursor-pointer rounded-full transition ${
                  importGrad === gIdx ? 'ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-[var(--surface-solid)]' : 'opacity-70 hover:opacity-100'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="grid min-w-0 flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11.5px] font-semibold text-[var(--ink-2)]">{pick('姓名', 'Name')}</label>
            <input type="text" maxLength={48} value={importName} onChange={(e) => onChangeName(e.target.value)} className="h-10 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 text-sm font-semibold text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:bg-[var(--surface-solid)]" />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-semibold text-[var(--ink-2)]">{pick('岗位', 'Role')}</label>
            <input type="text" maxLength={48} value={importRole} onChange={(e) => onChangeRole(e.target.value)} className="h-10 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:bg-[var(--surface-solid)]" />
          </div>
          {importWasRenamed && (
            <p className="text-[11.5px] font-medium text-[var(--accent)] sm:col-span-2 dark:text-[#60a5fa]">
              {pick(`本机已有同名员工，已自动更名为「${importName}」，可按需修改`, `An employee with this name exists—renamed to "${importName}". You can edit it.`)}
            </p>
          )}
        </div>
      </div>

      {payload.summary && (
        <div className="text-[13px] leading-relaxed text-[var(--ink)]">
          <span className="font-semibold text-[var(--ink-2)]">{pick('简介：', 'Summary: ')}</span>
          {payload.summary}
        </div>
      )}
      {payload.strengths.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('擅长：', 'Strengths:')}</span>
          {payload.strengths.map((st, idx) => (
            <span key={idx} className="rounded-full bg-[var(--fill-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink)]">{st}</span>
          ))}
        </div>
      )}

      {payload.officialSkills.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('官方专业技能（可勾选）', 'Official Skills (optional)')}</div>
          <div className="flex flex-wrap gap-2">
            {payload.officialSkills.map((skillId) => {
              const checked = importSelectedSkills.includes(skillId);
              return (
                <button
                  key={skillId}
                  type="button"
                  onClick={() => onToggleSkill(skillId)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                    checked ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/30 dark:text-[#60a5fa]' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
                  }`}
                >
                  <Check size={12} className={checked ? 'opacity-100' : 'opacity-25'} />
                  <span>{getOfficialSkillLabel(skillId, locale)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {payload.instructions && (
        <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/65 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--ink)]">{pick('工作规程与红线（点击明文核对）', 'Instructions & Core Rules (inspect full text)')}</span>
            <button type="button" onClick={onToggleInstructions} className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]">
              <span>{importInstructionsOpen ? pick('收起', 'Collapse') : pick('展开全文', 'Show full text')}</span>
              {importInstructionsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>
          <p className={`mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[var(--ink-2)] ${importInstructionsOpen ? '' : 'line-clamp-3'}`}>{payload.instructions}</p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--sep)] pt-3">
        <button type="button" onClick={onResetCode} className="min-h-[42px] flex-1 cursor-pointer rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)] sm:flex-none">
          {pick('重新粘贴', 'Paste Again')}
        </button>
        <button
          type="button"
          data-testid="import-confirm-hire-btn"
          disabled={!prereqReady || !importName.trim() || importingHire}
          onClick={onConfirmHire}
          className="inline-flex min-h-[42px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none dark:bg-[#0068d6]"
        >
          {importingHire ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          <span>{pick('立即上岗', 'Start Working')}</span>
        </button>
      </div>
    </div>
  );
}
