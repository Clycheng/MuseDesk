import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, ArrowLeft, Check, ChevronDown, ChevronUp, Loader2, ShieldCheck, Sparkles, X } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { GRADS } from '@/lib/constants';
import { resolveUniqueEmployeeName } from '@/lib/curatedEmployees';
import {
  buildProfileFromSharePayload,
  decodeEmployeeShareCode,
  getOfficialSkillLabel,
  type ShareableEmployeePayload,
} from '@/lib/employeeShare';
import { useT } from '@/lib/i18n';
import type { Agent, AgentProfile, EngineKey, Skill } from '@/types/musedesk';
import { filterOfficialSkillWhitelist, formatShareCodeError } from './talentStudioTypes';

export interface TalentImportViewProps {
  variant: 'embedded' | 'modal';
  prereqReady: boolean;
  readyEngine: EngineKey | null;
  defaultWorkspacePath?: string;
  agents: Agent[];
  skills: Skill[];
  prereqBanner: ReactNode;
  onBack: () => void;
  onCloseModal: () => void;
  onCreateCurated: (
    name: string,
    role: string,
    engine: EngineKey,
    workspacePath: string | undefined,
    profile: AgentProfile,
    greeting: string,
  ) => boolean;
}

export function TalentImportView({
  variant,
  prereqReady,
  readyEngine,
  defaultWorkspacePath,
  agents,
  skills,
  prereqBanner,
  onBack,
  onCloseModal,
  onCreateCurated,
}: TalentImportViewProps) {
  const { pick, locale } = useT();
  const [importCodeRaw, setImportCodeRaw] = useState('');
  const [importName, setImportName] = useState('');
  const [importRole, setImportRole] = useState('');
  const [importGrad, setImportGrad] = useState(0);
  const [importSelectedSkills, setImportSelectedSkills] = useState<string[]>([]);
  const [importInstructionsOpen, setImportInstructionsOpen] = useState(false);
  const [importWasRenamed, setImportWasRenamed] = useState(false);
  const [importingHire, setImportingHire] = useState(false);
  const lastImportKeyRef = useRef('');

  const officialSkillWhitelist = useMemo(() => filterOfficialSkillWhitelist(skills), [skills]);
  const decodedImport = useMemo(() => {
    if (!importCodeRaw.trim()) return null;
    return decodeEmployeeShareCode(importCodeRaw, officialSkillWhitelist);
  }, [importCodeRaw, officialSkillWhitelist]);

  const importErrorText = useMemo(() => {
    if (!decodedImport || decodedImport.ok) return '';
    return formatShareCodeError(decodedImport.errorCode, pick);
  }, [decodedImport, pick]);

  useEffect(() => {
    if (!decodedImport?.ok || !decodedImport.payload) {
      lastImportKeyRef.current = '';
      return;
    }
    const payload = decodedImport.payload;
    const key = `${payload.name}|${payload.role}|${payload.grad}|${payload.officialSkills.join(',')}|${payload.instructions.length}`;
    if (lastImportKeyRef.current === key) return;
    lastImportKeyRef.current = key;
    const unique = resolveUniqueEmployeeName(payload.name, agents.map((a) => a.name));
    setImportName(unique);
    setImportRole(payload.role || pick('AI 员工', 'AI Employee'));
    setImportGrad(payload.grad ?? 0);
    setImportSelectedSkills([...payload.officialSkills]);
    setImportWasRenamed(unique !== payload.name.trim());
    setImportInstructionsOpen(false);
  }, [decodedImport, agents, pick]);

  const handleConfirmImportHire = (payload: ShareableEmployeePayload) => {
    if (!prereqReady || !readyEngine || importingHire) return;
    const finalName = importName.trim() || payload.name;
    const finalRole = importRole.trim() || payload.role || pick('AI 员工', 'AI Employee');
    const profile = buildProfileFromSharePayload(payload, importSelectedSkills, importGrad);
    const greeting =
      payload.greeting.trim() ||
      pick(`你好，我是${finalName}，负责${finalRole}。请直接把任务发给我。`, `Hi, I'm ${finalName}, your ${finalRole}. Send over your first task whenever you're ready.`);
    setImportingHire(true);
    const ok = onCreateCurated(finalName, finalRole, readyEngine, defaultWorkspacePath, profile, greeting);
    setImportingHire(false);
    if (ok) {
      onBack();
      if (variant === 'modal') onCloseModal();
    }
  };

  const payload = decodedImport?.ok ? decodedImport.payload : undefined;
  const skippedCount = decodedImport?.skippedSkillCount ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
        >
          <ArrowLeft size={14} />
          <span>{pick('返回寻人桌面', 'Back to Talent Studio')}</span>
        </button>
        {variant === 'modal' && (
          <button
            type="button"
            onClick={onCloseModal}
            aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div>
        <h2 className="text-[20px] font-bold tracking-tight text-[var(--ink)]">
          {pick('粘贴分享口令，10 秒复刻同款 AI 员工', 'Paste a share code to clone this AI employee in 10s')}
        </h2>
        <p className="mt-1 text-[13px] text-[var(--ink-2)]">
          {pick('仅导入白名单公开配置与内置官方技能，不执行任何外部脚本，全程不经云端存储。', 'Imports only whitelisted settings and built-in official skills—zero scripts and never stored in the cloud.')}
        </p>
      </div>

      {!prereqReady && prereqBanner}

      <div>
        <textarea
          data-testid="import-share-code-input"
          rows={4}
          value={importCodeRaw}
          onChange={(e) => setImportCodeRaw(e.target.value)}
          placeholder={pick('在此粘贴以 MUSEDESK-EMP-V1: 开头的分享口令…', 'Paste share code starting with MUSEDESK-EMP-V1: …')}
          className="w-full resize-none break-all rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)] p-3.5 font-mono text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]/25"
        />
        {importErrorText && (
          <div data-testid="import-share-code-error" role="alert" className="mt-2 flex items-start gap-2 rounded-xl border border-red-500/30 bg-[#fef2f2] px-3 py-2 text-xs font-medium text-[#991b1b] dark:bg-[#2f1517] dark:text-[#fca5a5]">
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <span>{importErrorText}</span>
          </div>
        )}
      </div>

      {payload && (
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
                    onClick={() => setImportGrad(gIdx)}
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
                <input
                  type="text"
                  maxLength={48}
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 text-sm font-semibold text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:bg-[var(--surface-solid)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] font-semibold text-[var(--ink-2)]">{pick('岗位', 'Role')}</label>
                <input
                  type="text"
                  maxLength={48}
                  value={importRole}
                  onChange={(e) => setImportRole(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:bg-[var(--surface-solid)]"
                />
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
                      onClick={() => setImportSelectedSkills((prev) => (prev.includes(skillId) ? prev.filter((x) => x !== skillId) : [...prev, skillId]))}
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
                <button
                  type="button"
                  onClick={() => setImportInstructionsOpen((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                >
                  <span>{importInstructionsOpen ? pick('收起', 'Collapse') : pick('展开全文', 'Show full text')}</span>
                  {importInstructionsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              </div>
              <p className={`mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[var(--ink-2)] ${importInstructionsOpen ? '' : 'line-clamp-3'}`}>
                {payload.instructions}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--sep)] pt-3">
            <button
              type="button"
              onClick={() => setImportCodeRaw('')}
              className="min-h-[42px] flex-1 cursor-pointer rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)] sm:flex-none"
            >
              {pick('重新粘贴', 'Paste Again')}
            </button>
            <button
              type="button"
              data-testid="import-confirm-hire-btn"
              disabled={!prereqReady || !importName.trim() || importingHire}
              onClick={() => handleConfirmImportHire(payload)}
              className="inline-flex min-h-[42px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none dark:bg-[#0068d6]"
            >
              {importingHire ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
              <span>{pick('立即上岗', 'Start Working')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
