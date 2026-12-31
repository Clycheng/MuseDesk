import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, ArrowLeft, X } from 'lucide-react';
import { resolveUniqueEmployeeName } from '@/lib/curatedEmployees';
import {
  buildProfileFromSharePayload,
  decodeEmployeeShareCode,
  type ShareableEmployeePayload,
} from '@/lib/employeeShare';
import { useT } from '@/lib/i18n';
import type { Agent, AgentProfile, EngineKey, Skill } from '@/types/musedesk';
import { TalentImportReviewCard, toggleSkillSelection } from './TalentImportReviewCard';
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
  variant, prereqReady, readyEngine, defaultWorkspacePath, agents, skills, prereqBanner,
  onBack, onCloseModal, onCreateCurated,
}: TalentImportViewProps) {
  const { pick } = useT();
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
    if (!decodedImport?.ok || !decodedImport.payload) { lastImportKeyRef.current = ''; return; }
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
        <button type="button" onClick={onBack} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]">
          <ArrowLeft size={14} />
          <span>{pick('返回寻人桌面', 'Back to Talent Studio')}</span>
        </button>
        {variant === 'modal' && (
          <button type="button" onClick={onCloseModal} aria-label={pick('关闭', 'Close')} className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]">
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
        <TalentImportReviewCard
          payload={payload}
          skippedCount={skippedCount}
          prereqReady={prereqReady}
          importName={importName}
          importRole={importRole}
          importGrad={importGrad}
          importSelectedSkills={importSelectedSkills}
          importInstructionsOpen={importInstructionsOpen}
          importWasRenamed={importWasRenamed}
          importingHire={importingHire}
          onChangeName={setImportName}
          onChangeRole={setImportRole}
          onChangeGrad={setImportGrad}
          onToggleSkill={(skillId) => setImportSelectedSkills((prev) => toggleSkillSelection(prev, skillId))}
          onToggleInstructions={() => setImportInstructionsOpen((v) => !v)}
          onResetCode={() => setImportCodeRaw('')}
          onConfirmHire={() => handleConfirmImportHire(payload)}
        />
      )}
    </div>
  );
}
