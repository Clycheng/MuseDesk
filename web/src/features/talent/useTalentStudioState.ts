import { useEffect, useMemo, useRef, useState } from 'react';
import { getFirstReadyEngine } from '@/lib/constants';
import {
  buildCuratedBasePresetInput,
  buildCuratedEmployeeProfile,
  getCuratedEmployeeCopy,
  resolveUniqueEmployeeName,
  type CuratedEmployee,
  type CuratedEmployeeCategory,
} from '@/lib/curatedEmployees';
import {
  clearGenesisDraft,
  formatGenesisFileError,
  loadGenesisDraft,
  saveGenesisDraft,
  validateGenesisFiles,
  type GenesisPendingFile,
} from '@/lib/genesisDraft';
import { useT } from '@/lib/i18n';
import {
  buildFinalGenesisConfirmPayload,
  buildSkillNameMap,
  filterCuratedEmployees,
  getHiredPresetIds,
  type QuickHireInfo,
  type StudioView,
  type TalentStudioProps,
} from './talentStudioTypes';

export function useTalentStudioState(props: TalentStudioProps) {
  const {
    variant, open, onClose, host, agents, skills, wsStatus, defaultWorkspacePath,
    genesisSession, onCreateCurated, onStartGenesis, onConfirmGenesis,
    onCancelGenesis, onMinimizeGenesis,
  } = props;
  const { locale } = useT();
  const isZh = locale === 'zh-CN';
  const hostId = host?.id || '';

  const [view, setView] = useState<StudioView>('browse');
  const [category, setCategory] = useState<'all' | CuratedEmployeeCategory>('all');
  const [prompt, setPrompt] = useState('');
  const [restoredHint, setRestoredHint] = useState(false);
  const [files, setFiles] = useState<GenesisPendingFile[]>([]);
  const [fileError, setFileError] = useState('');
  const [selectedPreset, setSelectedPreset] = useState<CuratedEmployee | null>(null);
  const [specializePrompt, setSpecializePrompt] = useState('');
  const [specializeFiles, setSpecializeFiles] = useState<GenesisPendingFile[]>([]);
  const [specializeFileError, setSpecializeFileError] = useState('');
  const [quickHireInfo, setQuickHireInfo] = useState<QuickHireInfo | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [convergingStep, setConvergingStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [dismissedInProgressGid, setDismissedInProgressGid] = useState('');
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  );

  const [draftInitId, setDraftInitId] = useState('');
  const [finalName, setFinalName] = useState('');
  const [finalRole, setFinalRole] = useState('');
  const [finalGrad, setFinalGrad] = useState(0);
  const [finalSummary, setFinalSummary] = useState('');
  const [finalInstructions, setFinalInstructions] = useState('');
  const [finalOfficialIds, setFinalOfficialIds] = useState<string[]>([]);
  const [finalIncludeCustomSkill, setFinalIncludeCustomSkill] = useState(true);
  const [confirmSubmitted, setConfirmSubmitted] = useState(false);

  const lastGenesisRequestRef = useRef<Parameters<TalentStudioProps['onStartGenesis']>[0] | null>(null);
  const wasWatchingStageRef = useRef('');
  const convergedIdRef = useRef('');
  const convergingActiveGidRef = useRef('');
  const convergeTimersRef = useRef<number[]>([]);
  const quickHireTimersRef = useRef<number[]>([]);

  const clearConvergeTimers = () => {
    for (const timer of convergeTimersRef.current) window.clearTimeout(timer);
    convergeTimersRef.current = [];
    convergingActiveGidRef.current = '';
  };

  const clearQuickHireTimers = () => {
    for (const timer of quickHireTimersRef.current) window.clearTimeout(timer);
    quickHireTimersRef.current = [];
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => () => { clearConvergeTimers(); clearQuickHireTimers(); }, []);

  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  const readyEngine = useMemo(() => getFirstReadyEngine(host), [host]);
  const prereqReady = hostOnline && Boolean(readyEngine);
  const existingNames = useMemo(() => agents.map((a) => a.name), [agents]);
  const skillNameMap = useMemo(() => buildSkillNameMap(skills), [skills]);
  const officialSkillOptions = useMemo(() => skills.filter((s) => s.source === 'official'), [skills]);
  const hiredPresetIds = useMemo(() => getHiredPresetIds(agents), [agents]);
  const visiblePresets = useMemo(() => filterCuratedEmployees(category), [category]);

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

  useEffect(() => {
    if (hostId) saveGenesisDraft(hostId, prompt, 'create');
  }, [hostId, prompt]);

  useEffect(() => {
    if (!open) { clearConvergeTimers(); wasWatchingStageRef.current = ''; setConvergingStep(0); return; }
    if (!genesisSession) {
      clearConvergeTimers(); wasWatchingStageRef.current = ''; setConvergingStep(0);
      if (confirmSubmitted) {
        setConfirmSubmitted(false); setView('browse'); setDraftInitId('');
        if (variant === 'modal') onClose();
      } else if (view === 'genesis-stage' || view === 'genesis-review') {
        setView('browse');
      }
      return;
    }
    if (genesisSession.minimized) { clearConvergeTimers(); wasWatchingStageRef.current = ''; setConvergingStep(0); return; }
    if (genesisSession.status === 'ready' || genesisSession.status === 'confirming') {
      if (genesisSession.draft && draftInitId !== genesisSession.genesisId) {
        const d = genesisSession.draft;
        setDraftInitId(genesisSession.genesisId);
        setFinalName(d.name || ''); setFinalRole(d.role || ''); setFinalGrad(typeof d.grad === 'number' ? d.grad : 0);
        setFinalSummary(d.summary || ''); setFinalInstructions(d.instructions || '');
        setFinalOfficialIds(
          d.matchedOfficialSkillIds && d.matchedOfficialSkillIds.length > 0
            ? d.matchedOfficialSkillIds
            : (d.skillRefs || []).filter((r) => r.source === 'official').map((r) => r.id),
        );
        setFinalIncludeCustomSkill(Boolean(d.customSkill));
      }
      if (genesisSession.status === 'ready' && wasWatchingStageRef.current === genesisSession.genesisId && convergedIdRef.current !== genesisSession.genesisId) {
        convergedIdRef.current = genesisSession.genesisId;
        clearConvergeTimers(); convergingActiveGidRef.current = genesisSession.genesisId; setView('genesis-stage');
        const finish = () => { convergingActiveGidRef.current = ''; setConvergingStep(0); setView('genesis-review'); };
        if (reducedMotion) {
          setConvergingStep(4);
          convergeTimersRef.current.push(window.setTimeout(finish, 150));
        } else {
          setConvergingStep(1);
          convergeTimersRef.current.push(
            window.setTimeout(() => setConvergingStep(2), 240),
            window.setTimeout(() => setConvergingStep(3), 480),
            window.setTimeout(() => setConvergingStep(4), 700),
            window.setTimeout(finish, 960),
          );
        }
      } else if (convergingActiveGidRef.current !== genesisSession.genesisId) {
        setView('genesis-review');
      }
    } else if (genesisSession.status === 'uploading' || genesisSession.status === 'running') {
      wasWatchingStageRef.current = genesisSession.genesisId; setView('genesis-stage');
    } else if (genesisSession.status === 'error') {
      clearConvergeTimers(); wasWatchingStageRef.current = ''; setConvergingStep(0); setView('genesis-stage');
    }
  }, [open, genesisSession, draftInitId, confirmSubmitted, variant, onClose, view, reducedMotion]);

  useEffect(() => {
    if (!open || view !== 'genesis-stage' || !genesisSession || genesisSession.status === 'error') return;
    const id = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [open, view, genesisSession]);

  const handleModalCloseRequest = () => {
    clearConvergeTimers(); wasWatchingStageRef.current = ''; setConvergingStep(0);
    if (genesisSession && (genesisSession.status === 'uploading' || genesisSession.status === 'running' || genesisSession.status === 'ready')) {
      onMinimizeGenesis(); onClose(); return;
    }
    setView('browse'); setSelectedPreset(null); setQuickHireInfo(null); onClose();
  };

  useEffect(() => {
    if (variant !== 'modal' || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (cancelConfirmOpen) { setCancelConfirmOpen(false); return; }
      handleModalCloseRequest();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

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
    if (!prereqReady || !readyEngine || (!prompt.trim() && files.length === 0)) return;
    setFileError(''); setDismissedInProgressGid(''); clearConvergeTimers(); setConvergingStep(0);
    const payload = { mode: 'create' as const, prompt: prompt.trim(), engine: readyEngine, locale, files };
    lastGenesisRequestRef.current = payload; setView('genesis-stage');
    await onStartGenesis(payload);
  };

  const handleStartSpecialize = async () => {
    if (!prereqReady || !readyEngine || !selectedPreset || (!specializePrompt.trim() && specializeFiles.length === 0)) return;
    setSpecializeFileError(''); setDismissedInProgressGid(''); clearConvergeTimers(); setConvergingStep(0);
    const payload = { mode: 'specialize' as const, prompt: specializePrompt.trim(), engine: readyEngine, locale, basePreset: buildCuratedBasePresetInput(selectedPreset, locale), files: specializeFiles };
    lastGenesisRequestRef.current = payload; setView('genesis-stage');
    await onStartGenesis(payload);
  };

  const handleRetryGenesis = async () => {
    clearConvergeTimers(); setConvergingStep(0); setDismissedInProgressGid('');
    const cached = lastGenesisRequestRef.current;
    if (cached) { setView('genesis-stage'); await onStartGenesis({ ...cached, engine: readyEngine || cached.engine, locale }); return; }
    const mode = genesisSession?.mode || 'create';
    const fallbackPrompt = (mode === 'specialize' ? specializePrompt.trim() : prompt.trim()) || genesisSession?.prompt?.trim() || '';
    const fallbackFiles = mode === 'specialize' ? specializeFiles : files;
    if (!fallbackPrompt && fallbackFiles.length === 0) { setView('browse'); return; }
    const payload: Parameters<TalentStudioProps['onStartGenesis']>[0] = {
      mode, prompt: fallbackPrompt, engine: readyEngine || undefined, locale, files: fallbackFiles,
      ...(mode === 'specialize' && selectedPreset ? { basePreset: buildCuratedBasePresetInput(selectedPreset, locale) } : {}),
    };
    lastGenesisRequestRef.current = payload; setView('genesis-stage');
    await onStartGenesis(payload);
  };

  const handleHirePresetDirect = (emp: CuratedEmployee) => {
    if (!prereqReady || !readyEngine) return;
    const copy = getCuratedEmployeeCopy(emp, locale);
    const uniqueName = resolveUniqueEmployeeName(copy.name, existingNames);
    setQuickHireInfo({ name: uniqueName, role: copy.role, grad: emp.grad, skillCount: emp.skillRefs.length, step: 1 });
    setView('quick-onboarding');
    if (!onCreateCurated(uniqueName, copy.role, readyEngine, defaultWorkspacePath, buildCuratedEmployeeProfile(emp, locale), copy.greeting)) {
      setView('preset-detail'); setQuickHireInfo(null); return;
    }
    clearQuickHireTimers();
    const fast = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    quickHireTimersRef.current.push(
      window.setTimeout(() => setQuickHireInfo((p) => (p ? { ...p, step: 2 } : null)), fast ? 120 : 320),
      window.setTimeout(() => setQuickHireInfo((p) => (p ? { ...p, step: 3 } : null)), fast ? 240 : 680),
      window.setTimeout(() => setQuickHireInfo((p) => (p ? { ...p, step: 4 } : null)), fast ? 360 : 1020),
      window.setTimeout(() => { setQuickHireInfo(null); setView('browse'); setSelectedPreset(null); if (variant === 'modal') onClose(); }, fast ? 520 : 1480),
    );
  };

  const handleConfirmFinalHire = () => {
    if (!genesisSession) return;
    const payload = buildFinalGenesisConfirmPayload({
      session: genesisSession, finalName, finalRole, finalGrad, finalSummary, finalInstructions,
      finalOfficialIds, finalIncludeCustomSkill, readyEngine, defaultWorkspacePath,
    });
    if (payload && onConfirmGenesis(payload)) {
      setConfirmSubmitted(true);
      if (hostId) clearGenesisDraft(hostId, 'create');
      setPrompt(''); setFiles([]); setSpecializePrompt(''); setSpecializeFiles([]);
    }
  };

  const handleBackFromStage = () => {
    clearConvergeTimers(); wasWatchingStageRef.current = ''; setConvergingStep(0);
    if (genesisSession && (genesisSession.errorCode === 'genesis_in_progress' || genesisSession.status === 'running' || genesisSession.status === 'uploading' || genesisSession.status === 'ready' || genesisSession.status === 'confirming')) {
      setDismissedInProgressGid(genesisSession.genesisId); onMinimizeGenesis(); setView('browse'); return;
    }
    if (genesisSession?.status === 'error') onCancelGenesis(genesisSession.genesisId);
    setView('browse');
  };

  const handleConfirmCancelStage = () => {
    setCancelConfirmOpen(false); clearConvergeTimers(); wasWatchingStageRef.current = ''; setConvergingStep(0);
    onCancelGenesis(genesisSession?.genesisId); setView('browse');
  };

  const handleMinimizeStage = () => {
    clearConvergeTimers(); wasWatchingStageRef.current = ''; setConvergingStep(0);
    onMinimizeGenesis();
    if (variant === 'modal') onClose(); else setView('browse');
  };

  const elapsedSec = genesisSession ? Math.max(1, Math.floor((Math.max(nowTick, genesisSession.startedAt) - genesisSession.startedAt) / 1000)) : 0;
  const resolveSkillTitle = (id: string) => { const found = skillNameMap.get(id); return found ? (isZh ? found.zh : found.en) : id; };

  return {
    view, setView, category, setCategory, prompt, setPrompt, restoredHint, files, setFiles, fileError, setFileError,
    selectedPreset, setSelectedPreset, specializePrompt, setSpecializePrompt, specializeFiles, setSpecializeFiles,
    specializeFileError, setSpecializeFileError, quickHireInfo, cancelConfirmOpen, setCancelConfirmOpen,
    convergingStep, setConvergingStep, dismissedInProgressGid, setDismissedInProgressGid, reducedMotion,
    finalName, setFinalName, finalRole, setFinalRole, finalGrad, setFinalGrad, finalSummary, setFinalSummary,
    finalInstructions, setFinalInstructions, finalOfficialIds, setFinalOfficialIds, finalIncludeCustomSkill, setFinalIncludeCustomSkill,
    hostOnline, readyEngine, prereqReady, officialSkillOptions, hiredPresetIds, visiblePresets, elapsedSec,
    resolveSkillTitle, clearConvergeTimers, handleModalCloseRequest, addIncomingFiles,
    handleStartCreateGenesis, handleStartSpecialize, handleRetryGenesis, handleHirePresetDirect,
    handleConfirmFinalHire, handleBackFromStage, handleConfirmCancelStage, handleMinimizeStage,
  };
}
