import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileText,
  KeyRound,
  Loader2,
  Paperclip,
  Shield,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { APPLE_SPRING, getFirstReadyEngine, GRADS, PROFILE_LIMITS } from '@/lib/constants';
import {
  buildCuratedBasePresetInput,
  buildCuratedEmployeeProfile,
  CURATED_EMPLOYEE_CATEGORIES,
  CURATED_EMPLOYEES,
  getCuratedEmployeeCopy,
  resolveUniqueEmployeeName,
  type CuratedEmployee,
  type CuratedEmployeeCategory,
} from '@/lib/curatedEmployees';
import {
  clearGenesisDraft,
  formatGenesisFileError,
  formatGenesisFileSize,
  GENESIS_ACCEPT_ATTR,
  GENESIS_MAX_FILES,
  loadGenesisDraft,
  saveGenesisDraft,
  validateGenesisFiles,
  type GenesisPendingFile,
} from '@/lib/genesisDraft';
import {
  buildProfileFromSharePayload,
  decodeEmployeeShareCode,
  getOfficialSkillLabel,
  type ShareCodeErrorCode,
  type ShareableEmployeePayload,
} from '@/lib/employeeShare';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { WsConnectionStatus } from '@/lib/ws';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Agent, AgentProfile, EngineKey, Host, Skill, SkillRef } from '@/types/musedesk';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import { GenesisHeroRevealCard } from '@/components/genesis/GenesisHeroRevealCard';
import { GenesisTheaterStage } from '@/components/genesis/GenesisTheaterStage';
import { syncGreetingWithName } from '@/components/genesis/genesisStageHelpers';

type StudioView =
  | 'browse'
  | 'preset-detail'
  | 'specialize-setup'
  | 'quick-onboarding'
  | 'genesis-stage'
  | 'genesis-review'
  | 'import-code';

export interface TalentStudioProps {
  variant: 'embedded' | 'modal';
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agents: Agent[];
  skills: Skill[];
  wsStatus: WsConnectionStatus;
  uiMode?: UIMode;
  defaultWorkspacePath?: string;
  genesisSession?: GenesisSessionView;
  onOpenManualCreate: () => void;
  onOpenEngines: () => void;
  onOpenWizard: () => void;
  onSwitchToGeek?: () => void;
  onCreateCurated: (
    name: string,
    role: string,
    engine: EngineKey,
    workspacePath: string | undefined,
    profile: AgentProfile,
    greeting: string,
  ) => boolean;
  onStartGenesis: (payload: {
    mode: 'create' | 'specialize';
    prompt: string;
    engine?: EngineKey;
    locale: string;
    basePreset?: ReturnType<typeof buildCuratedBasePresetInput>;
    files?: GenesisPendingFile[];
  }) => Promise<boolean>;
  onConfirmGenesis: (payload: {
    genesisId: string;
    name: string;
    role: string;
    engine?: EngineKey;
    workspacePath?: string;
    greeting?: string;
    profile: AgentProfile;
    includeCustomSkill?: boolean;
  }) => boolean;
  onCancelGenesis: (genesisId?: string) => void;
  onMinimizeGenesis: () => void;
  onResumeGenesisView?: () => void;
  onTriggerNodeUpgrade?: () => void;
  canOnlineUpgrade?: boolean;
}

const INSPIRATION_CHIPS = [
  {
    zh: '盯紧电商投放数据、敢说真话的冷面增长分析师',
    en: 'A candid growth analyst focused on ad ROI',
  },
  {
    zh: '帮我把零散口述和会议录音整理成清晰周报的行政助理',
    en: 'An ops assistant turning raw notes into weekly reports',
  },
  {
    zh: '熟悉 B2B 合同条款、专门挑出付款和违约风险的法务顾问',
    en: 'A B2B contract advisor flagging payment and liability risks',
  },
];

export function TalentStudio({
  variant,
  open,
  onClose,
  host,
  agents,
  skills,
  wsStatus,
  uiMode = 'simple',
  defaultWorkspacePath,
  genesisSession,
  onOpenManualCreate,
  onOpenEngines,
  onOpenWizard,
  onCreateCurated,
  onStartGenesis,
  onConfirmGenesis,
  onCancelGenesis,
  onMinimizeGenesis,
  onResumeGenesisView,
  onTriggerNodeUpgrade,
  canOnlineUpgrade = false,
}: TalentStudioProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const hostId = host?.id || '';

  const [view, setView] = useState<StudioView>('browse');
  const [importCodeRaw, setImportCodeRaw] = useState('');
  const [importName, setImportName] = useState('');
  const [importRole, setImportRole] = useState('');
  const [importGrad, setImportGrad] = useState(0);
  const [importSelectedSkills, setImportSelectedSkills] = useState<string[]>([]);
  const [importInstructionsOpen, setImportInstructionsOpen] = useState(false);
  const [importWasRenamed, setImportWasRenamed] = useState(false);
  const [importingHire, setImportingHire] = useState(false);
  const [category, setCategory] = useState<'all' | CuratedEmployeeCategory>('all');
  const [prompt, setPrompt] = useState('');
  const [restoredHint, setRestoredHint] = useState(false);
  const [files, setFiles] = useState<GenesisPendingFile[]>([]);
  const [fileError, setFileError] = useState('');
  const [dragHover, setDragHover] = useState(false);

  const [selectedPreset, setSelectedPreset] = useState<CuratedEmployee | null>(null);
  const [presetInstructionsExpanded, setPresetInstructionsExpanded] = useState(false);

  const [specializePrompt, setSpecializePrompt] = useState('');
  const [specializeFiles, setSpecializeFiles] = useState<GenesisPendingFile[]>([]);
  const [specializeFileError, setSpecializeFileError] = useState('');

  // Quick onboarding 3-step Apple Wallet state
  const [quickHireInfo, setQuickHireInfo] = useState<{
    name: string;
    role: string;
    grad: number;
    skillCount: number;
    step: 1 | 2 | 3 | 4;
  } | null>(null);

  // Genesis stage UI states
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [convergingStep, setConvergingStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [dismissedInProgressGid, setDismissedInProgressGid] = useState('');
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  );

  // Act 4 editable final card state
  const [draftInitId, setDraftInitId] = useState('');
  const [finalName, setFinalName] = useState('');
  const [finalRole, setFinalRole] = useState('');
  const [finalGrad, setFinalGrad] = useState(0);
  const [finalSummary, setFinalSummary] = useState('');
  const [finalInstructions, setFinalInstructions] = useState('');
  const [finalCustomizeOpen, setFinalCustomizeOpen] = useState(false);
  const [finalInstructionsExpanded, setFinalInstructionsExpanded] = useState(false);
  const [finalOfficialIds, setFinalOfficialIds] = useState<string[]>([]);
  const [finalIncludeCustomSkill, setFinalIncludeCustomSkill] = useState(true);
  const [finalCustomPreviewOpen, setFinalCustomPreviewOpen] = useState(false);
  const [confirmSubmitted, setConfirmSubmitted] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const specializeFileInputRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const lastGenesisRequestRef = useRef<Parameters<TalentStudioProps['onStartGenesis']>[0] | null>(null);
  const wasWatchingStageRef = useRef('');
  const convergedIdRef = useRef('');
  const convergingActiveGidRef = useRef('');
  const convergeTimersRef = useRef<number[]>([]);

  const clearConvergeTimers = () => {
    for (const timer of convergeTimersRef.current) {
      window.clearTimeout(timer);
    }
    convergeTimersRef.current = [];
    convergingActiveGidRef.current = '';
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => () => clearConvergeTimers(), []);

  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  const readyEngine = useMemo(() => getFirstReadyEngine(host), [host]);
  const hasReadyEngine = Boolean(readyEngine);
  const prereqReady = hostOnline && hasReadyEngine;

  const existingNames = useMemo(() => agents.map((a) => a.name), [agents]);

  const skillNameMap = useMemo(() => {
    const map = new Map<string, { zh: string; en: string }>();
    for (const sk of skills) {
      map.set(sk.name, {
        zh: sk.displayName || sk.name,
        en: sk.displayNameEn || sk.displayName || sk.name,
      });
    }
    return map;
  }, [skills]);

  const officialSkillOptions = useMemo(
    () => skills.filter((s) => s.source === 'official'),
    [skills],
  );

  const hiredPresetIds = useMemo(() => {
    const set = new Set<string>();
    const nameSet = new Set(agents.map((a) => a.name.trim().toLowerCase()));
    for (const a of agents) {
      if (a.profile?.presetId) set.add(a.profile.presetId);
    }
    for (const emp of CURATED_EMPLOYEES) {
      if (nameSet.has(emp.zh.name.toLowerCase()) || nameSet.has(emp.en.name.toLowerCase())) {
        set.add(emp.presetId);
      }
    }
    return set;
  }, [agents]);

  const visiblePresets = useMemo(
    () => (category === 'all' ? CURATED_EMPLOYEES : CURATED_EMPLOYEES.filter((e) => e.category === category)),
    [category],
  );

  // Restore saved prompt draft from sessionStorage when opening / switching host
  useEffect(() => {
    if (!open || !hostId) return;
    const saved = loadGenesisDraft(hostId, 'create');
    if (saved && !prompt) {
      setPrompt(saved);
      setRestoredHint(true);
      const timer = window.setTimeout(() => setRestoredHint(false), 3000);
      return () => window.clearTimeout(timer);
    }
  }, [open, hostId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save draft to sessionStorage on change
  useEffect(() => {
    if (!hostId) return;
    saveGenesisDraft(hostId, prompt, 'create');
  }, [hostId, prompt]);

  // Sync studio view with active genesis session when open
  useEffect(() => {
    if (!open) {
      clearConvergeTimers();
      wasWatchingStageRef.current = '';
      setConvergingStep(0);
      return;
    }
    if (!genesisSession) {
      clearConvergeTimers();
      wasWatchingStageRef.current = '';
      setConvergingStep(0);
      if (confirmSubmitted) {
        setConfirmSubmitted(false);
        setView('browse');
        setDraftInitId('');
        if (variant === 'modal') onClose();
      } else if (view === 'genesis-stage' || view === 'genesis-review') {
        setView('browse');
      }
      return;
    }
    if (genesisSession.minimized) {
      clearConvergeTimers();
      wasWatchingStageRef.current = '';
      setConvergingStep(0);
      return;
    }
    if (genesisSession.status === 'ready' || genesisSession.status === 'confirming') {
      if (genesisSession.draft && draftInitId !== genesisSession.genesisId) {
        const d = genesisSession.draft;
        setDraftInitId(genesisSession.genesisId);
        setFinalName(d.name || '');
        setFinalRole(d.role || '');
        setFinalGrad(typeof d.grad === 'number' ? d.grad : 0);
        setFinalSummary(d.summary || '');
        setFinalInstructions(d.instructions || '');
        setFinalOfficialIds(
          d.matchedOfficialSkillIds && d.matchedOfficialSkillIds.length > 0
            ? d.matchedOfficialSkillIds
            : (d.skillRefs || []).filter((r) => r.source === 'official').map((r) => r.id),
        );
        setFinalIncludeCustomSkill(Boolean(d.customSkill));
        setFinalCustomizeOpen(false);
        setFinalInstructionsExpanded(false);
        setFinalCustomPreviewOpen(false);
      }

      if (
        genesisSession.status === 'ready' &&
        wasWatchingStageRef.current === genesisSession.genesisId &&
        convergedIdRef.current !== genesisSession.genesisId
      ) {
        convergedIdRef.current = genesisSession.genesisId;
        clearConvergeTimers();
        convergingActiveGidRef.current = genesisSession.genesisId;
        setView('genesis-stage');
        if (reducedMotion) {
          setConvergingStep(4);
          convergeTimersRef.current.push(
            window.setTimeout(() => {
              convergingActiveGidRef.current = '';
              setConvergingStep(0);
              setView('genesis-review');
            }, 150),
          );
        } else {
          setConvergingStep(1);
          convergeTimersRef.current.push(window.setTimeout(() => setConvergingStep(2), 240));
          convergeTimersRef.current.push(window.setTimeout(() => setConvergingStep(3), 480));
          convergeTimersRef.current.push(window.setTimeout(() => setConvergingStep(4), 700));
          convergeTimersRef.current.push(
            window.setTimeout(() => {
              convergingActiveGidRef.current = '';
              setConvergingStep(0);
              setView('genesis-review');
            }, 960),
          );
        }
      } else if (convergingActiveGidRef.current !== genesisSession.genesisId) {
        setView('genesis-review');
      }
    } else if (genesisSession.status === 'uploading' || genesisSession.status === 'running') {
      wasWatchingStageRef.current = genesisSession.genesisId;
      setView('genesis-stage');
    } else if (genesisSession.status === 'error') {
      clearConvergeTimers();
      wasWatchingStageRef.current = '';
      setConvergingStep(0);
      setView('genesis-stage');
    }
  }, [open, genesisSession, draftInitId, confirmSubmitted, variant, onClose, view, reducedMotion]);

  // Elapsed seconds ticker during active genesis stage
  useEffect(() => {
    if (!open || view !== 'genesis-stage' || !genesisSession || genesisSession.status === 'error') return;
    const id = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [open, view, genesisSession]);

  // Escape key closes modal safely
  useEffect(() => {
    if (variant !== 'modal' || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (cancelConfirmOpen) {
        setCancelConfirmOpen(false);
        return;
      }
      handleModalCloseRequest();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleModalCloseRequest = () => {
    clearConvergeTimers();
    wasWatchingStageRef.current = '';
    setConvergingStep(0);
    if (genesisSession && (genesisSession.status === 'uploading' || genesisSession.status === 'running' || genesisSession.status === 'ready')) {
      onMinimizeGenesis();
      onClose();
      return;
    }
    setView('browse');
    setSelectedPreset(null);
    setQuickHireInfo(null);
    onClose();
  };

  const addIncomingFiles = (fileList: FileList | File[], target: 'create' | 'specialize') => {
    const incoming = Array.from(fileList).map((f) => ({ name: f.name, size: f.size, file: f }));
    if (incoming.length === 0) return;
    if (target === 'create') {
      const { accepted, errors } = validateGenesisFiles(files, incoming);
      if (accepted.length > 0) setFiles((prev) => [...prev, ...accepted]);
      setFileError(errors.length > 0 ? formatGenesisFileError(errors[0], locale) : '');
    } else {
      const { accepted, errors } = validateGenesisFiles(specializeFiles, incoming);
      if (accepted.length > 0) setSpecializeFiles((prev) => [...prev, ...accepted]);
      setSpecializeFileError(errors.length > 0 ? formatGenesisFileError(errors[0], locale) : '');
    }
  };

  const handleStartCreateGenesis = async () => {
    if (!prereqReady || !readyEngine) return;
    if (!prompt.trim() && files.length === 0) return;
    setFileError('');
    setDismissedInProgressGid('');
    clearConvergeTimers();
    setConvergingStep(0);
    const payload = {
      mode: 'create' as const,
      prompt: prompt.trim(),
      engine: readyEngine,
      locale,
      files,
    };
    lastGenesisRequestRef.current = payload;
    setView('genesis-stage');
    await onStartGenesis(payload);
  };

  const handleStartSpecialize = async () => {
    if (!prereqReady || !readyEngine || !selectedPreset) return;
    if (!specializePrompt.trim() && specializeFiles.length === 0) return;
    setSpecializeFileError('');
    setDismissedInProgressGid('');
    clearConvergeTimers();
    setConvergingStep(0);
    const payload = {
      mode: 'specialize' as const,
      prompt: specializePrompt.trim(),
      engine: readyEngine,
      locale,
      basePreset: buildCuratedBasePresetInput(selectedPreset, locale),
      files: specializeFiles,
    };
    lastGenesisRequestRef.current = payload;
    setView('genesis-stage');
    await onStartGenesis(payload);
  };

  const handleRetryGenesis = async () => {
    clearConvergeTimers();
    setConvergingStep(0);
    setDismissedInProgressGid('');
    const cached = lastGenesisRequestRef.current;
    if (cached) {
      setView('genesis-stage');
      await onStartGenesis({
        ...cached,
        engine: readyEngine || cached.engine,
        locale,
      });
      return;
    }
    const mode = genesisSession?.mode || 'create';
    const fallbackPrompt =
      (mode === 'specialize' ? specializePrompt.trim() : prompt.trim()) ||
      genesisSession?.prompt?.trim() ||
      '';
    const fallbackFiles = mode === 'specialize' ? specializeFiles : files;
    if (!fallbackPrompt && fallbackFiles.length === 0) {
      setView('browse');
      return;
    }
    const fallbackPayload: Parameters<TalentStudioProps['onStartGenesis']>[0] = {
      mode,
      prompt: fallbackPrompt,
      engine: readyEngine || undefined,
      locale,
      ...(mode === 'specialize' && selectedPreset
        ? { basePreset: buildCuratedBasePresetInput(selectedPreset, locale) }
        : {}),
      files: fallbackFiles,
    };
    lastGenesisRequestRef.current = fallbackPayload;
    setView('genesis-stage');
    await onStartGenesis(fallbackPayload);
  };

  const handleHirePresetDirect = (emp: CuratedEmployee) => {
    if (!prereqReady || !readyEngine) return;
    const copy = getCuratedEmployeeCopy(emp, locale);
    const uniqueName = resolveUniqueEmployeeName(copy.name, existingNames);
    const profile = buildCuratedEmployeeProfile(emp, locale);

    setQuickHireInfo({
      name: uniqueName,
      role: copy.role,
      grad: emp.grad,
      skillCount: emp.skillRefs.length,
      step: 1,
    });
    setView('quick-onboarding');

    const sent = onCreateCurated(
      uniqueName,
      copy.role,
      readyEngine,
      defaultWorkspacePath,
      profile,
      copy.greeting,
    );
    if (!sent) {
      setView('preset-detail');
      setQuickHireInfo(null);
      return;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tStep2 = reducedMotion ? 120 : 320;
    const tStep3 = reducedMotion ? 240 : 680;
    const tStep4 = reducedMotion ? 360 : 1020;
    const tClose = reducedMotion ? 520 : 1480;

    window.setTimeout(() => {
      setQuickHireInfo((prev) => (prev ? { ...prev, step: 2 } : null));
    }, tStep2);
    window.setTimeout(() => {
      setQuickHireInfo((prev) => (prev ? { ...prev, step: 3 } : null));
    }, tStep3);
    window.setTimeout(() => {
      setQuickHireInfo((prev) => (prev ? { ...prev, step: 4 } : null));
    }, tStep4);
    window.setTimeout(() => {
      setQuickHireInfo(null);
      setView('browse');
      setSelectedPreset(null);
      if (variant === 'modal') onClose();
    }, tClose);
  };

  const handleConfirmFinalHire = () => {
    if (!genesisSession?.draft) return;
    const d = genesisSession.draft;
    const trimmedName = finalName.trim() || d.name;
    const trimmedRole = finalRole.trim() || d.role;
    const skillRefs: SkillRef[] = finalOfficialIds.map((id) => ({
      id,
      source: 'official',
      version: '1.0.0',
    }));
    const profile: AgentProfile = {
      ...(d.presetId ? { presetId: d.presetId } : {}),
      grad: finalGrad,
      summary: finalSummary.trim() || d.summary,
      instructions: finalInstructions.trim() || d.instructions,
      strengths: d.strengths,
      examplePrompts: d.examplePrompts,
      skillRefs,
      boundSkills: finalOfficialIds,
    };
    const syncedGreeting = syncGreetingWithName(d.greeting, d.name, trimmedName);
    const ok = onConfirmGenesis({
      genesisId: genesisSession.genesisId,
      name: trimmedName,
      role: trimmedRole,
      engine: readyEngine || undefined,
      workspacePath: defaultWorkspacePath,
      greeting: syncedGreeting,
      profile,
      includeCustomSkill: finalIncludeCustomSkill && Boolean(d.customSkill),
    });
    if (ok) {
      setConfirmSubmitted(true);
      if (hostId) clearGenesisDraft(hostId, 'create');
      setPrompt('');
      setFiles([]);
      setSpecializePrompt('');
      setSpecializeFiles([]);
    }
  };

  const isFocusingGenesis = prompt.trim().length > 0 || files.length > 0;
  const elapsedSec = genesisSession
    ? Math.max(1, Math.floor((Math.max(nowTick, genesisSession.startedAt) - genesisSession.startedAt) / 1000))
    : 0;

  const resolveSkillTitle = (id: string) => {
    const found = skillNameMap.get(id);
    if (found) return isZh ? found.zh : found.en;
    return id;
  };

  const renderPrereqBanner = () => {
    if (prereqReady) return null;
    return (
      <div
        data-testid="talent-prereq-banner"
        className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/30 bg-[#fef3c7] px-4 py-3 text-xs text-[#92400e] dark:border-amber-400/25 dark:bg-[#2e2412] dark:text-[#fcd34d]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <AlertCircle size={15} className="shrink-0" />
          <span className="font-medium leading-relaxed">
            {!hostOnline
              ? pick(
                  '你的电脑当前未在线，暂时无法发起创生或雇佣。',
                  'Your computer is offline. Connect it to hire or create an AI employee.',
                )
              : pick(
                  '还没有就绪的 AI 模型引擎，配置好即可现场创生 AI 员工。',
                  'No AI model engine is ready yet. Configure one to create AI employees locally.',
                )}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            if (variant === 'modal') onClose();
            if (!hostOnline) onOpenWizard();
            else onOpenEngines();
          }}
          className="inline-flex h-8 shrink-0 items-center rounded-full bg-amber-900/12 px-3.5 text-xs font-semibold text-[#92400e] transition hover:bg-amber-900/20 dark:bg-amber-300/15 dark:text-[#fcd34d]"
        >
          {!hostOnline ? pick('连接电脑', 'Connect Computer') : pick('去配置引擎', 'Configure Engine')}
        </button>
      </div>
    );
  };

  const renderConcurrentRecoveryBanner = () => {
    if (!genesisSession || view !== 'browse') return null;
    const isReady = genesisSession.status === 'ready' || genesisSession.status === 'confirming';
    const isError = genesisSession.status === 'error';
    const step = genesisSession.act === 'act1_identity' ? 1 : genesisSession.act === 'act2_skills' ? 2 : 3;
    return (
      <div
        data-testid="genesis-recovery-banner"
        className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] px-4 py-2.5 text-xs text-[var(--accent)] dark:text-[#60a5fa]"
      >
        <div className="flex items-center gap-2 font-semibold">
          <Sparkles size={14} className="shrink-0" />
          <span>
            {isReady
              ? pick('新员工定妆完成 · 点击确认上岗', 'New employee ready · Click to confirm')
              : isError
                ? pick('创生过程遇到问题 · 点击查看详情', 'Creation hit an issue · Click to inspect')
                : pick(
                    `当前有一位 AI 员工正在创生中（第 ${step}/3 幕）`,
                    `An AI employee is currently being created (Step ${step}/3)`,
                  )}
          </span>
        </div>
        <button
          type="button"
          data-testid="genesis-resume-btn"
          onClick={() => {
            onResumeGenesisView?.();
            setView(isReady ? 'genesis-review' : 'genesis-stage');
          }}
          className="inline-flex h-7.5 items-center rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white dark:bg-[#0068d6]"
        >
          {isReady ? pick('去确认上岗', 'Review & Hire') : pick('查看创生进度', 'View Progress')}
        </button>
      </div>
    );
  };

  const renderBrowseView = () => (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[22px] font-bold tracking-tight text-[var(--ink)] sm:text-[24px]">
            {variant === 'embedded'
              ? pick('组建你的 AI 团队', 'Build Your AI Team')
              : pick('雇佣 AI 员工', 'Hire AI Employee')}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--ink-2)]">
            {pick(
              '说清岗位或喂入资料现场创生，也可以直接聘用官方精选，上岗就能派活。',
              'Describe a role or drop in files to craft one locally, or hire a curated specialist right away.',
            )}
          </p>
        </div>
        {variant === 'modal' && (
          <button
            type="button"
            onClick={handleModalCloseRequest}
            aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {renderPrereqBanner()}
      {renderConcurrentRecoveryBanner()}

      {/* Upper Spotlight Genesis Box */}
      <div>
        <div
          data-testid="talent-genesis-box"
          onDragEnter={(e) => {
            e.preventDefault();
            setDragHover(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragHover(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragHover(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragHover(false);
            if (e.dataTransfer.files?.length) addIncomingFiles(e.dataTransfer.files, 'create');
          }}
          className={`relative rounded-[22px] border p-4 shadow-xs transition ${
            dragHover
              ? 'border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/35'
              : 'border-[var(--sep)] bg-[var(--surface-solid)] focus-within:border-[var(--accent)]/60 focus-within:ring-2 focus-within:ring-[var(--accent)]/20'
          }`}
        >
          {dragHover && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[22px] bg-[var(--surface-solid)]/85 px-4 text-center text-sm font-semibold text-[var(--accent)] backdrop-blur-xs dark:text-[#60a5fa]">
              {pick(
                '松开即可喂给 TA 研读（最多 5 份，单份 ≤ 10 MB，总计 ≤ 25 MB）',
                'Drop files to study locally (up to 5 files, 10 MB each, 25 MB total)',
              )}
            </div>
          )}

          <textarea
            ref={promptRef}
            data-testid="talent-genesis-input"
            value={prompt}
            onChange={(e) => {
              const val = e.target.value;
              if (Array.from(val).length <= 1000) setPrompt(val);
            }}
            rows={2}
            placeholder={pick(
              '描述你想雇的 AI 员工，例如：帮我盯紧跨境投放数据、敢说真话的增长分析师',
              'Describe the AI employee you want, e.g., a candid growth analyst who watches ad ROI closely',
            )}
            className="min-h-[68px] max-h-[160px] w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
          />

          {Array.from(prompt).length > 850 && (
            <div className="mt-1 text-right text-[11px] tabular-nums text-[var(--ink-3)]">
              {Array.from(prompt).length}/1000
            </div>
          )}

          {files.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {files.map((f) => (
                <span
                  key={f.id}
                  data-testid="talent-file-chip"
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--fill-2)] px-2.5 py-1 text-xs text-[var(--ink)]"
                >
                  <FileText size={12} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
                  <span className="max-w-[160px] truncate font-medium">{f.name}</span>
                  <span className="shrink-0 text-[11px] text-[var(--ink-3)]">{formatGenesisFileSize(f.size)}</span>
                  <button
                    type="button"
                    aria-label={pick(`移除 ${f.name}`, `Remove ${f.name}`)}
                    onClick={() => {
                      setFiles((prev) => prev.filter((x) => x.id !== f.id));
                      setFileError('');
                    }}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] hover:bg-[var(--fill)] hover:text-[var(--ink)]"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              <span className="ml-1 text-[11px] font-medium tabular-nums text-[var(--ink-3)]">
                {files.length}/{GENESIS_MAX_FILES}
              </span>
            </div>
          )}

          {fileError && (
            <div
              data-testid="talent-file-error"
              role="alert"
              className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-[#fef3c7] px-3 py-2 text-xs font-medium text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]"
            >
              <AlertCircle size={13} className="shrink-0" />
              <span>{fileError}</span>
            </div>
          )}

          {restoredHint && (
            <div className="mt-2 text-xs font-medium text-[var(--accent)] dark:text-[#60a5fa]">
              {pick('已恢复你刚才写的员工描述', 'Restored your previous description')}
            </div>
          )}

          <input
            ref={fileInputRef}
            data-testid="talent-file-input"
            type="file"
            accept={GENESIS_ACCEPT_ATTR}
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) addIncomingFiles(e.target.files, 'create');
              e.target.value = '';
            }}
          />

          <div className="mt-3 flex flex-col gap-2.5 border-t border-[var(--sep)]/70 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
                >
                  <Paperclip size={13} />
                  <span>{pick('喂给 TA 资料', 'Add Files')}</span>
                </button>
                <button
                  type="button"
                  data-testid="talent-open-import-btn"
                  onClick={() => {
                    setImportCodeRaw('');
                    setImportName('');
                    setImportRole('');
                    setImportGrad(0);
                    setImportSelectedSkills([]);
                    setImportInstructionsOpen(false);
                    setImportWasRenamed(false);
                    setImportingHire(false);
                    setView('import-code');
                  }}
                  className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
                >
                  <KeyRound size={13} />
                  <span>{pick('粘贴口令导入', 'Import Share Code')}</span>
                </button>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-2)]">
                <Shield size={12} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  {pick(
                    '资料仅在你的电脑本地分析，不上传云端',
                    'Files stay on your computer and are never uploaded to the cloud',
                  )}
                </span>
              </span>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2">
              {isFocusingGenesis && (
                <button
                  type="button"
                  onClick={() => {
                    setPrompt('');
                    setFiles([]);
                    setFileError('');
                  }}
                  className="h-9 rounded-full px-3 text-xs font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)]"
                >
                  {pick('清空', 'Clear')}
                </button>
              )}
              <button
                type="button"
                data-testid="talent-start-genesis"
                disabled={!prereqReady || (!prompt.trim() && files.length === 0)}
                onClick={() => void handleStartCreateGenesis()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-xs transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
              >
                <Sparkles size={13} />
                <span>{pick('开始创生', 'Start Creating')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* 3 Inspiration Chips (only when input and files are empty) */}
        {!isFocusingGenesis && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] font-medium text-[var(--ink-3)]">
              {pick('灵感试试：', 'Try:')}
            </span>
            {INSPIRATION_CHIPS.map((chip, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setPrompt(isZh ? chip.zh : chip.en);
                  requestAnimationFrame(() => promptRef.current?.focus());
                }}
                className="rounded-full bg-[var(--fill-2)] px-3 py-1 text-[11.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
              >
                {isZh ? chip.zh : chip.en}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Lower Official Curated Wall (gentle focus dimming when typing) */}
      <div
        data-testid="talent-presets-section"
        className={`transition-all duration-300 ${isFocusingGenesis ? 'scale-[0.992] opacity-55 hover:opacity-95' : 'scale-100 opacity-100'}`}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--ink)]">
            {pick('官方精选 · 随时上岗', 'Official Curated · Ready Now')}
          </h3>
          <div
            data-testid="talent-category-tabs"
            role="tablist"
            className="flex flex-wrap items-center gap-1.5"
          >
            {CURATED_EMPLOYEE_CATEGORIES.map((cat) => {
              const active = category === cat.key;
              const count =
                cat.key === 'all'
                  ? CURATED_EMPLOYEES.length
                  : CURATED_EMPLOYEES.filter((e) => e.category === cat.key).length;
              return (
                <button
                  key={cat.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-category={cat.key}
                  onClick={() => setCategory(cat.key)}
                  className={`inline-flex h-7.5 items-center gap-1 rounded-full px-3 text-xs font-medium transition ${
                    active
                      ? 'bg-[var(--accent)] text-white shadow-xs dark:bg-[#0068d6]'
                      : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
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
                onClick={() => {
                  setSelectedPreset(emp);
                  setPresetInstructionsExpanded(false);
                  setView('preset-detail');
                }}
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
                <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-[var(--ink-2)]">
                  {copy.summary}
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {emp.skillRefs.map((ref) => (
                    <span
                      key={ref.id}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] dark:text-[#60a5fa]"
                    >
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

      {/* Footer Manual Fallback */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)]/70 pt-4 text-xs text-[var(--ink-3)]">
        <span>{pick('想自己填写表单快速建人？', 'Prefer filling out the manual form directly?')}</span>
        <button
          type="button"
          data-testid="talent-manual-fallback"
          onClick={() => {
            if (variant === 'modal') onClose();
            onOpenManualCreate();
          }}
          className="inline-flex items-center gap-1 font-semibold text-[var(--ink-2)] transition hover:text-[var(--ink)]"
        >
          <span>{pick('直接手动配置', 'Manual Setup')}</span>
          <ChevronRight size={13} />
        </button>
      </div>
    </div>
  );

  const renderPresetDetailView = () => {
    if (!selectedPreset) return null;
    const copy = getCuratedEmployeeCopy(selectedPreset, locale);
    const catMeta = CURATED_EMPLOYEE_CATEGORIES.find((c) => c.key === selectedPreset.category);
    return (
      <div data-testid="preset-detail-view" className="space-y-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setView('browse')}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
          >
            <ArrowLeft size={13} />
            <span>{pick('返回寻人桌面', 'Back to Talent Studio')}</span>
          </button>
          {variant === 'modal' && (
            <button
              type="button"
              onClick={handleModalCloseRequest}
              aria-label={pick('关闭', 'Close')}
              className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {renderPrereqBanner()}

        <div className="flex items-start gap-4">
          <AgentAvatar name={copy.name} grad={selectedPreset.grad} size={60} />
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
                <span
                  key={st}
                  className="rounded-full bg-[var(--fill-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink)]"
                >
                  {st}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* 3 Core Red Lines */}
        <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-4">
          <div className="mb-2.5 text-xs font-bold text-[var(--ink)]">
            {pick('TA 的 3 条工作红线', '3 Core Rules')}
          </div>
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

        {/* Equipped Official Skills */}
        <div>
          <div className="mb-2 text-xs font-bold text-[var(--ink-2)]">
            {pick('已装配专业技能', 'Equipped Skills')}
          </div>
          <div className="flex flex-wrap gap-2">
            {selectedPreset.skillRefs.map((ref) => (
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

        {/* Working Guidelines Preview */}
        <div className="rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[var(--ink-2)]">
              {pick('核心工作规程预览', 'Working Guidelines Preview')}
            </span>
            <button
              type="button"
              onClick={() => setPresetInstructionsExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
            >
              <span>{presetInstructionsExpanded ? pick('收起', 'Collapse') : pick('展开全文', 'Show more')}</span>
              <ChevronDown size={13} className={`transition-transform ${presetInstructionsExpanded ? 'rotate-180' : ''}`} />
            </button>
          </div>
          <p
            className={`text-xs break-words whitespace-pre-wrap text-[var(--ink-2)] ${
              presetInstructionsExpanded ? 'leading-[1.65]' : 'line-clamp-3 leading-relaxed'
            }`}
          >
            {copy.instructions}
          </p>
        </div>

        {/* Starter Prompts */}
        <div>
          <div className="mb-2 text-xs font-bold text-[var(--ink-2)]">
            {pick('上岗后你可以这样派活', 'Try Assigning These')}
          </div>
          <ul className="space-y-1.5">
            {copy.examplePrompts.map((ex, i) => (
              <li
                key={i}
                className="rounded-xl bg-[var(--fill-2)] px-3.5 py-2 text-xs leading-relaxed text-[var(--ink)]"
              >
                {ex}
              </li>
            ))}
          </ul>
        </div>

        {/* Sticky Actions */}
        <div className="flex flex-col gap-2.5 border-t border-[var(--sep)] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            data-testid="preset-specialize-btn"
            disabled={!prereqReady}
            onClick={() => {
              setSpecializePrompt('');
              setSpecializeFiles([]);
              setSpecializeFileError('');
              setView('specialize-setup');
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Wrench size={14} />
            <span>{pick('按我的业务特训（10–15s）', 'Customize for My Work (10–15s)')}</span>
          </button>
          <button
            type="button"
            data-testid="preset-hire-now"
            disabled={!prereqReady}
            onClick={() => handleHirePresetDirect(selectedPreset)}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
          >
            <Sparkles size={14} />
            <span>{pick('立即上岗（3–5s）', 'Start Working (3–5s)')}</span>
          </button>
        </div>
      </div>
    );
  };

  const renderSpecializeSetupView = () => {
    if (!selectedPreset) return null;
    const copy = getCuratedEmployeeCopy(selectedPreset, locale);
    const canStart = prereqReady && (specializePrompt.trim().length > 0 || specializeFiles.length > 0);
    return (
      <div data-testid="specialize-setup" className="space-y-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setView('preset-detail')}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
          >
            <ArrowLeft size={13} />
            <span>{pick('返回简历', 'Back to Profile')}</span>
          </button>
          {variant === 'modal' && (
            <button
              type="button"
              onClick={handleModalCloseRequest}
              aria-label={pick('关闭', 'Close')}
              className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* Base preset summary card */}
        <div className="flex items-center gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-3.5">
          <AgentAvatar name={copy.name} grad={selectedPreset.grad} size={42} />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-[var(--ink)]">
              {pick(
                `基于「${copy.name} · ${copy.role}」进行业务特训`,
                `Customizing "${copy.name} · ${copy.role}" for your work`,
              )}
            </div>
            <div className="mt-0.5 truncate text-xs text-[var(--ink-2)]">
              {pick('将保留原有 3 条核心红线，并按你的行业规则锻造专属零脚本技能。', 'Keeps the 3 core rules and crafts an exclusive zero-script skill for your business.')}
            </div>
          </div>
        </div>

        {/* Business requirement textarea */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">
            {pick('补充你的行业、业务规则或重点关注项', 'Add your industry, business rules, or focus areas')}
          </label>
          <textarea
            value={specializePrompt}
            onChange={(e) => setSpecializePrompt(e.target.value)}
            rows={4}
            placeholder={pick(
              `告诉${copy.name}你的行业、业务规则或重点关注项，例如：我们是 B2B SaaS，合同重点盯数据归属与 SLA 违约金`,
              `Tell ${copy.name} your industry, business rules, or priorities, e.g., B2B SaaS focusing on data ownership and SLA penalties`,
            )}
            className="w-full rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3.5 text-sm leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20"
          />
        </div>

        {/* Local file upload */}
        <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/50 p-3.5">
          <input
            ref={specializeFileInputRef}
            type="file"
            accept={GENESIS_ACCEPT_ATTR}
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) addIncomingFiles(e.target.files, 'specialize');
              e.target.value = '';
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => specializeFileInputRef.current?.click()}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3.5 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 hover:bg-[var(--fill)] dark:ring-white/10"
            >
              <Paperclip size={13} />
              <span>{pick('喂给 TA 资料', 'Add Files')}</span>
            </button>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-2)]">
              <Shield size={12} className="text-emerald-600 dark:text-emerald-400" />
              <span>{pick('资料仅在你的电脑本地分析，不上传云端', 'Files stay on your computer and are never uploaded to the cloud')}</span>
            </span>
          </div>

          {specializeFiles.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {specializeFiles.map((f) => (
                <span
                  key={f.id}
                  data-testid="talent-file-chip"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-xs ring-1 ring-black/6 dark:ring-white/10"
                >
                  <FileText size={12} className="text-[var(--accent)] dark:text-[#60a5fa]" />
                  <span className="max-w-[160px] truncate">{f.name}</span>
                  <span className="text-[11px] text-[var(--ink-3)]">{formatGenesisFileSize(f.size)}</span>
                  <button
                    type="button"
                    onClick={() => setSpecializeFiles((prev) => prev.filter((x) => x.id !== f.id))}
                    className="text-[var(--ink-3)] hover:text-[var(--ink)]"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {specializeFileError && (
            <div
              data-testid="talent-file-error"
              className="mt-2 rounded-xl bg-[#fef3c7] px-3 py-2 text-xs font-medium text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]"
            >
              {specializeFileError}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--sep)] pt-4">
          <button
            type="button"
            onClick={() => setView('preset-detail')}
            className="min-h-[44px] rounded-full bg-[var(--fill)] px-5 text-sm font-semibold text-[var(--ink)]"
          >
            {pick('取消', 'Cancel')}
          </button>
          <button
            type="button"
            data-testid="specialize-start"
            disabled={!canStart}
            onClick={() => void handleStartSpecialize()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
          >
            <Sparkles size={14} />
            <span>{pick('开始特训', 'Start Training')}</span>
          </button>
        </div>
      </div>
    );
  };

  const renderQuickOnboardingView = () => {
    if (!quickHireInfo) return null;
    const steps = [
      { idx: 1, label: pick('建立员工档案与工作规程', 'Saving profile & guidelines') },
      { idx: 2, label: pick(`装配 ${quickHireInfo.skillCount} 项官方专业技能`, `Equipping ${quickHireInfo.skillCount} official skills`) },
      { idx: 3, label: pick('准备报到与单聊对话', 'Opening direct chat') },
    ];
    return (
      <div className="flex min-h-[380px] flex-col items-center justify-center py-6">
        <div
          data-testid="quick-onboarding-card"
          aria-live="polite"
          className="w-full max-w-[400px] rounded-[26px] border border-[var(--sep)] bg-[var(--surface-solid)] p-6 text-center shadow-lg"
        >
          {quickHireInfo.step === 4 && (
            <div className="mb-3 inline-flex items-center gap-1 rounded-full bg-emerald-500/14 px-3 py-1 text-xs font-semibold text-[#065f46] dark:text-[#6ee7b7]">
              <CheckCircle2 size={13} />
              <span>{pick('已就位', 'Ready')}</span>
            </div>
          )}
          <div className="flex justify-center">
            <AgentAvatar name={quickHireInfo.name} grad={quickHireInfo.grad} size={64} />
          </div>
          <div className="mt-3 flex items-center justify-center gap-1.5">
            <h3 className="text-lg font-bold text-[var(--ink)]">{quickHireInfo.name}</h3>
            <AIBadge />
          </div>
          <p className="mt-0.5 text-xs font-medium text-[var(--ink-2)]">{quickHireInfo.role}</p>

          <div className="mt-5 space-y-2.5 text-left">
            {steps.map((st) => {
              const done = quickHireInfo.step > st.idx;
              const active = quickHireInfo.step === st.idx;
              return (
                <div
                  key={st.idx}
                  className="flex items-center gap-2.5 rounded-xl bg-[var(--fill-2)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink)]"
                >
                  {done ? (
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white">
                      <Check size={12} strokeWidth={3} />
                    </span>
                  ) : active ? (
                    <Loader2 size={16} className="shrink-0 animate-spin text-[var(--accent)] dark:text-[#60a5fa]" />
                  ) : (
                    <span className="h-5 w-5 shrink-0 rounded-full border border-[var(--sep)]" />
                  )}
                  <span className={done ? 'text-[var(--ink)]' : active ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-3)]'}>
                    {st.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderGenesisStageView = () => (
    <GenesisTheaterStage
      session={genesisSession}
      prompt={genesisSession?.mode === 'specialize' ? specializePrompt : prompt}
      pendingFiles={genesisSession?.mode === 'specialize' ? specializeFiles : files}
      selectedPreset={selectedPreset}
      host={host}
      uiMode={uiMode}
      variant={variant}
      convergingStep={convergingStep}
      elapsedSec={elapsedSec}
      reducedMotion={reducedMotion}
      cancelConfirmOpen={cancelConfirmOpen}
      canOnlineUpgrade={canOnlineUpgrade}
      dismissedInProgressGid={dismissedInProgressGid}
      onRequestCancel={() => setCancelConfirmOpen(true)}
      onDismissCancel={() => setCancelConfirmOpen(false)}
      onConfirmCancel={() => {
        setCancelConfirmOpen(false);
        clearConvergeTimers();
        wasWatchingStageRef.current = '';
        setConvergingStep(0);
        onCancelGenesis(genesisSession?.genesisId);
        setView('browse');
      }}
      onMinimize={() => {
        clearConvergeTimers();
        wasWatchingStageRef.current = '';
        setConvergingStep(0);
        onMinimizeGenesis();
        if (variant === 'modal') onClose();
        else setView('browse');
      }}
      onRetry={() => void handleRetryGenesis()}
      onBackToBrowse={() => {
        clearConvergeTimers();
        wasWatchingStageRef.current = '';
        setConvergingStep(0);
        if (
          genesisSession &&
          (genesisSession.errorCode === 'genesis_in_progress' ||
            genesisSession.status === 'running' ||
            genesisSession.status === 'uploading' ||
            genesisSession.status === 'ready' ||
            genesisSession.status === 'confirming')
        ) {
          setDismissedInProgressGid(genesisSession.genesisId);
          onMinimizeGenesis();
          setView('browse');
          return;
        }
        if (genesisSession?.status === 'error') {
          onCancelGenesis(genesisSession.genesisId);
        }
        setView('browse');
      }}
      onOpenEngines={() => {
        if (variant === 'modal') onClose();
        onOpenEngines();
      }}
      onOpenWizard={() => {
        if (variant === 'modal') onClose();
        onOpenWizard();
      }}
      onTriggerNodeUpgrade={onTriggerNodeUpgrade}
      onResumeInProgress={() => {
        if (genesisSession?.genesisId) {
          setDismissedInProgressGid(genesisSession.genesisId);
        }
        onResumeGenesisView?.();
        if (genesisSession?.status === 'ready' && genesisSession.draft) {
          setView('genesis-review');
        }
      }}
      resolveSkillTitle={resolveSkillTitle}
    />
  );

  const renderGenesisReviewView = () => {
    const sess = genesisSession;
    const d = sess?.draft;
    if (!sess || !d) return null;
    const isConfirming = sess.status === 'confirming';
    const instrLen = Array.from(finalInstructions).length;
    const revealElapsedSec =
      sess.elapsedMs > 0 ? Math.max(1, Math.round(sess.elapsedMs / 1000)) : Math.max(1, elapsedSec);

    return (
      <div data-testid="genesis-final-card" className="space-y-4">
        {/* Act 4 Sovereign Specialist Pass Hero Reveal Card */}
        <GenesisHeroRevealCard
          draft={d}
          finalName={finalName}
          finalRole={finalRole}
          finalSummary={finalSummary}
          finalGrad={finalGrad}
          finalOfficialIds={finalOfficialIds}
          finalIncludeCustomSkill={finalIncludeCustomSkill}
          elapsedSec={revealElapsedSec}
          reducedMotion={reducedMotion}
          onChangeGrad={(g) => setFinalGrad(g)}
          onClose={variant === 'modal' ? handleModalCloseRequest : undefined}
          resolveSkillTitle={resolveSkillTitle}
        />

        {/* Weak-model degraded gentle notice */}
        {(d.degraded || sess.degraded) && (
          <div
            data-testid="genesis-degraded-notice"
            className="flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-[#fef3c7] px-4 py-3 text-xs font-medium text-[#92400e] dark:border-amber-400/25 dark:bg-[#2e2412] dark:text-[#fcd34d]"
          >
            <AlertCircle size={15} className="shrink-0" />
            <span>
              {pick(
                '已完成核心设定，部分深度锻造已跳过，上岗后可随时在对话中继续调教。',
                'Core profile is ready. Some deep steps were skipped—you can keep refining in chat anytime.',
              )}
            </span>
          </div>
        )}

        {/* Quick Live-Sync Edit Strip + Collapsible Fine-Tune Drawer */}
        <div className="rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
                <span>{pick('员工姓名', 'Employee Name')}</span>
                <span className="font-normal text-[var(--ink-3)]">{pick('可随时改名', 'Rename anytime')}</span>
              </div>
              <input
                data-testid="genesis-name-input"
                aria-label={pick('员工姓名', 'Employee Name')}
                value={finalName}
                onChange={(e) => setFinalName(e.target.value)}
                className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3 text-sm font-semibold text-[var(--ink)] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">
                {pick('岗位名称', 'Role')}
              </label>
              <input
                aria-label={pick('岗位名称', 'Role')}
                value={finalRole}
                onChange={(e) => setFinalRole(e.target.value)}
                className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3 text-sm text-[var(--ink)] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
              />
            </div>
          </div>

          <button
            type="button"
            data-testid="genesis-customize-toggle"
            aria-expanded={finalCustomizeOpen}
            onClick={() => setFinalCustomizeOpen((v) => !v)}
            className="mt-3 flex w-full items-center justify-between rounded-xl bg-[var(--fill-2)] px-3 py-2 text-left text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
          >
            <span>
              {finalCustomizeOpen
                ? pick('收起详细微调', 'Hide details')
                : pick('展开微调工作规程、技能与派活示例', 'Fine-tune guidelines, skills & starter prompts')}
            </span>
            {finalCustomizeOpen ? (
              <ChevronUp size={14} className="shrink-0" />
            ) : (
              <ChevronDown size={14} className="shrink-0" />
            )}
          </button>

          {finalCustomizeOpen && (
            <div className="mt-4 space-y-4 border-t border-[var(--sep)] pt-4">
              {/* One-line Summary */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">
                  {pick('一句话定位', 'One-line Summary')}
                </label>
                <input
                  value={finalSummary}
                  onChange={(e) => {
                    if (Array.from(e.target.value).length <= PROFILE_LIMITS.summaryMaxLength) {
                      setFinalSummary(e.target.value);
                    }
                  }}
                  className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm text-[var(--ink)] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                />
              </div>

              {/* Core Working Guidelines (expandable/editable) */}
              <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/40 p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--ink-2)]">
                    {pick('核心工作规程与红线', 'Working Guidelines & Rules')}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
                      {instrLen}/{PROFILE_LIMITS.instructionsMaxChars}
                    </span>
                    <button
                      type="button"
                      onClick={() => setFinalInstructionsExpanded((v) => !v)}
                      className="text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                    >
                      {finalInstructionsExpanded
                        ? pick('收起编辑', 'Collapse')
                        : pick('展开编辑完整规程', 'Edit Full Guidelines')}
                    </button>
                  </div>
                </div>
                {finalInstructionsExpanded ? (
                  <textarea
                    value={finalInstructions}
                    onChange={(e) => {
                      if (Array.from(e.target.value).length <= PROFILE_LIMITS.instructionsMaxChars) {
                        setFinalInstructions(e.target.value);
                      }
                    }}
                    rows={6}
                    className="w-full rounded-xl bg-[var(--surface-solid)] p-3 text-xs leading-relaxed text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  />
                ) : (
                  <p className="line-clamp-4 text-xs leading-relaxed break-words whitespace-pre-wrap text-[var(--ink-2)]">
                    {finalInstructions}
                  </p>
                )}
              </div>

              {/* Exclusive Custom Skill + Official Skills Toggle */}
              <div className="space-y-3">
                {d.customSkill && (
                  <div className="rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/40 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-[var(--ink)]">
                        <input
                          type="checkbox"
                          checked={finalIncludeCustomSkill}
                          onChange={(e) => setFinalIncludeCustomSkill(e.target.checked)}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        <span>{d.customSkill.displayName}</span>
                        <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                          {pick('专属 · 零脚本', 'Exclusive · Text Only')}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setFinalCustomPreviewOpen((v) => !v)}
                        className="text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                      >
                        {finalCustomPreviewOpen ? pick('收起大纲', 'Hide Outline') : pick('预览大纲', 'Preview')}
                      </button>
                    </div>
                    <p className="mt-1 pl-6 text-xs text-[var(--ink-2)]">{d.customSkill.description}</p>
                    {finalCustomPreviewOpen && (
                      <pre className="mt-2.5 max-h-40 overflow-y-auto rounded-xl bg-[var(--surface-solid)] p-3 font-sans text-xs whitespace-pre-wrap text-[var(--ink-2)]">
                        {d.customSkill.markdown}
                      </pre>
                    )}
                  </div>
                )}

                <div>
                  <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">
                    {pick('装配的官方专业技能', 'Equipped Official Skills')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(officialSkillOptions.length > 0
                      ? officialSkillOptions.map((s) => s.name)
                      : finalOfficialIds
                    ).map((id) => {
                      const picked = finalOfficialIds.includes(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() =>
                            setFinalOfficialIds((prev) =>
                              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 6),
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                            picked
                              ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]'
                              : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                          }`}
                        >
                          {picked && <Check size={11} strokeWidth={3} />}
                          <span>{resolveSkillTitle(id)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Starter Prompts Preview */}
              {d.examplePrompts && d.examplePrompts.length > 0 && (
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">
                    {pick('上岗后一键派活示例', 'Starter Prompts After Hiring')}
                  </div>
                  <div className="space-y-1.5">
                    {d.examplePrompts.slice(0, 3).map((ex, i) => (
                      <div key={i} className="rounded-xl bg-[var(--fill-2)] px-3 py-2 text-xs text-[var(--ink)]">
                        {ex}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Bottom Action Bar */}
        <div className="safe-pb flex items-center justify-between gap-3 border-t border-[var(--sep)] pt-4">
          <button
            type="button"
            disabled={isConfirming}
            onClick={() => {
              clearConvergeTimers();
              setConvergingStep(0);
              onCancelGenesis(sess.genesisId);
              setView('browse');
            }}
            className="min-h-[44px] flex-1 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45 sm:flex-none"
          >
            {pick('重新描述', 'Edit Prompt')}
          </button>
          <button
            type="button"
            data-testid="genesis-confirm-hire"
            disabled={isConfirming || !finalName.trim()}
            onClick={handleConfirmFinalHire}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6] sm:flex-none"
          >
            {isConfirming ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
            <span>{isConfirming ? pick('正在办理入职…', 'Hiring…') : pick('立即上岗', 'Start Working')}</span>
          </button>
        </div>
      </div>
    );
  };

  const officialSkillWhitelist = useMemo(() => {
    const ids = skills.filter((s) => s.source === 'official').map((s) => s.name);
    return ids.length > 0 ? ids : undefined;
  }, [skills]);

  const decodedImport = useMemo(() => {
    if (!importCodeRaw.trim()) return null;
    return decodeEmployeeShareCode(importCodeRaw, officialSkillWhitelist);
  }, [importCodeRaw, officialSkillWhitelist]);

  const importErrorText = useMemo(() => {
    if (!decodedImport || decodedImport.ok) return '';
    const mapError = (code?: ShareCodeErrorCode) => {
      switch (code) {
        case 'invalid_prefix':
          return pick(
            '口令格式不正确，请完整粘贴以 MUSEDESK-EMP-V1: 开头的内容',
            'Invalid code format—paste the full code starting with MUSEDESK-EMP-V1:',
          );
        case 'checksum_mismatch':
          return pick(
            '口令校验未通过，可能未复制完整或已被修改，请让好友重新发送',
            'Checksum mismatch—the code looks truncated or modified. Ask your friend to copy it again.',
          );
        case 'too_large':
          return pick(
            '口令长度超出安全上限（16 KB），已停止解析',
            'Share code exceeds the 16 KB safety limit and was rejected',
          );
        default:
          return pick(
            '无法解析该口令内容，请确认它是由 MuseDesk 生成的员工分享口令',
            'Could not parse this share code—confirm it was generated by MuseDesk',
          );
      }
    };
    return mapError(decodedImport.errorCode);
  }, [decodedImport, pick]);

  const lastImportKeyRef = useRef('');
  useEffect(() => {
    if (view !== 'import-code') {
      lastImportKeyRef.current = '';
      return;
    }
    if (!decodedImport?.ok || !decodedImport.payload) {
      lastImportKeyRef.current = '';
      return;
    }
    const payload = decodedImport.payload;
    const key = `${payload.name}|${payload.role}|${payload.grad}|${payload.officialSkills.join(',')}|${payload.instructions.length}`;
    if (lastImportKeyRef.current === key) return;
    lastImportKeyRef.current = key;
    const unique = resolveUniqueEmployeeName(
      payload.name,
      agents.map((a) => a.name),
    );
    setImportName(unique);
    setImportRole(payload.role || pick('AI 员工', 'AI Employee'));
    setImportGrad(payload.grad ?? 0);
    setImportSelectedSkills([...payload.officialSkills]);
    setImportWasRenamed(unique !== payload.name.trim());
    setImportInstructionsOpen(false);
  }, [view, decodedImport, agents, pick]);

  const handleConfirmImportHire = (payload: ShareableEmployeePayload) => {
    if (!prereqReady || !readyEngine || importingHire) return;
    const finalName = importName.trim() || payload.name;
    const finalRole = importRole.trim() || payload.role || pick('AI 员工', 'AI Employee');
    const profile = buildProfileFromSharePayload(payload, importSelectedSkills, importGrad);
    const greeting =
      payload.greeting.trim() ||
      pick(
        `你好，我是${finalName}，负责${finalRole}。请直接把任务发给我。`,
        `Hi, I'm ${finalName}, your ${finalRole}. Send over your first task whenever you're ready.`,
      );
    setImportingHire(true);
    const ok = onCreateCurated(
      finalName,
      finalRole,
      readyEngine,
      defaultWorkspacePath,
      profile,
      greeting,
    );
    setImportingHire(false);
    if (ok) {
      setView('browse');
      if (variant === 'modal') onClose();
    }
  };

  const renderImportCodeView = () => {
    const payload = decodedImport?.ok ? decodedImport.payload : undefined;
    const skippedCount = decodedImport?.skippedSkillCount ?? 0;

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setView('browse')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
          >
            <ArrowLeft size={14} />
            <span>{pick('返回寻人桌面', 'Back to Talent Studio')}</span>
          </button>
          {variant === 'modal' && (
            <button
              type="button"
              onClick={handleModalCloseRequest}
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
            {pick(
              '仅导入白名单公开配置与内置官方技能，不执行任何外部脚本，全程不经云端存储。',
              'Imports only whitelisted settings and built-in official skills—zero scripts and never stored in the cloud.',
            )}
          </p>
        </div>

        {!prereqReady && renderPrereqBanner()}

        <div>
          <textarea
            data-testid="import-share-code-input"
            rows={4}
            value={importCodeRaw}
            onChange={(e) => setImportCodeRaw(e.target.value)}
            placeholder={pick(
              '在此粘贴以 MUSEDESK-EMP-V1: 开头的分享口令…',
              'Paste share code starting with MUSEDESK-EMP-V1: …',
            )}
            className="w-full resize-none break-all rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)] p-3.5 font-mono text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]/25"
          />
          {importErrorText && (
            <div
              data-testid="import-share-code-error"
              role="alert"
              className="mt-2 flex items-start gap-2 rounded-xl border border-red-500/30 bg-[#fef2f2] px-3 py-2 text-xs font-medium text-[#991b1b] dark:bg-[#2f1517] dark:text-[#fca5a5]"
            >
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <span>{importErrorText}</span>
            </div>
          )}
        </div>

        {payload && (
          <div
            data-testid="import-review-card"
            className="space-y-4 rounded-[24px] border border-[var(--sep)] bg-[var(--surface-solid)] p-4 shadow-sm sm:p-5"
          >
            {/* Security verification trust tag */}
            <div className="space-y-1.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs dark:bg-emerald-500/15">
              <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
                <ShieldCheck size={15} className="shrink-0" />
                <span>
                  {pick(
                    '来自好友分享口令 · 已通过白名单与零脚本安全校验',
                    "From friend's share code · Passed whitelist & zero-script check",
                  )}
                </span>
              </div>
              {skippedCount > 0 && (
                <div className="pl-6 text-[11.5px] text-emerald-800/85 dark:text-emerald-300/85">
                  {pick(
                    `已自动跳过 ${skippedCount} 项非官方能力，仅保留内置安全技能`,
                    `Skipped ${skippedCount} non-official items; keeping built-in skills only`,
                  )}
                </div>
              )}
            </div>

            {/* Editable identity + color picker */}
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
                        importGrad === gIdx
                          ? 'ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-[var(--surface-solid)]'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div className="grid min-w-0 flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11.5px] font-semibold text-[var(--ink-2)]">
                    {pick('姓名', 'Name')}
                  </label>
                  <input
                    type="text"
                    maxLength={48}
                    value={importName}
                    onChange={(e) => setImportName(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 text-sm font-semibold text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:bg-[var(--surface-solid)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] font-semibold text-[var(--ink-2)]">
                    {pick('岗位', 'Role')}
                  </label>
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
                    {pick(
                      `本机已有同名员工，已自动更名为「${importName}」，可按需修改`,
                      `An employee with this name exists—renamed to "${importName}". You can edit it.`,
                    )}
                  </p>
                )}
              </div>
            </div>

            {/* Summary & strengths */}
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
                  <span
                    key={idx}
                    className="rounded-full bg-[var(--fill-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink)]"
                  >
                    {st}
                  </span>
                ))}
              </div>
            )}

            {/* Official zero-script skills selector */}
            {payload.officialSkills.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[var(--ink-2)]">
                  {pick('官方专业技能（可勾选）', 'Official Skills (optional)')}
                </div>
                <div className="flex flex-wrap gap-2">
                  {payload.officialSkills.map((skillId) => {
                    const checked = importSelectedSkills.includes(skillId);
                    return (
                      <button
                        key={skillId}
                        type="button"
                        onClick={() =>
                          setImportSelectedSkills((prev) =>
                            prev.includes(skillId)
                              ? prev.filter((x) => x !== skillId)
                              : [...prev, skillId],
                          )
                        }
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                          checked
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/30 dark:text-[#60a5fa]'
                            : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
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

            {/* Collapsible full-text instructions review */}
            {payload.instructions && (
              <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/65 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--ink)]">
                    {pick('工作规程与红线（点击明文核对）', 'Instructions & Core Rules (inspect full text)')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setImportInstructionsOpen((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                  >
                    <span>
                      {importInstructionsOpen
                        ? pick('收起', 'Collapse')
                        : pick('展开全文', 'Show full text')}
                    </span>
                    {importInstructionsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                </div>
                <p
                  className={`mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[var(--ink-2)] ${
                    importInstructionsOpen ? '' : 'line-clamp-3'
                  }`}
                >
                  {payload.instructions}
                </p>
              </div>
            )}

            {/* Bottom action bar */}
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
  };

  const innerContent = (
    <div
      data-testid="talent-studio"
      data-variant={variant}
      className={
        variant === 'embedded'
          ? 'mx-auto w-full max-w-[920px] px-4 py-6 sm:px-8 sm:py-9'
          : 'w-full overflow-x-hidden p-4 sm:p-7'
      }
    >
      {view === 'browse' && renderBrowseView()}
      {view === 'preset-detail' && renderPresetDetailView()}
      {view === 'specialize-setup' && renderSpecializeSetupView()}
      {view === 'quick-onboarding' && renderQuickOnboardingView()}
      {view === 'genesis-stage' && renderGenesisStageView()}
      {view === 'genesis-review' && renderGenesisReviewView()}
      {view === 'import-code' && renderImportCodeView()}
    </div>
  );

  if (variant === 'embedded') {
    if (!open) return null;
    return innerContent;
  }

  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={handleModalCloseRequest}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-md sm:items-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={APPLE_SPRING}
            onClick={(e) => e.stopPropagation()}
            className="h-[94dvh] w-full overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-[24px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/6 dark:ring-white/10 sm:h-auto sm:max-h-[88vh] sm:w-[calc(100vw-32px)] sm:max-w-[920px] sm:rounded-[28px]"
          >
            {innerContent}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
