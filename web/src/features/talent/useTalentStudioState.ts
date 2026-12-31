import { useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { getFirstReadyEngine } from '@/lib/constants';
import { buildCuratedBasePresetInput, buildCuratedEmployeeProfile, getCuratedEmployeeCopy, resolveUniqueEmployeeName, type CuratedEmployee, type CuratedEmployeeCategory } from '@/lib/curatedEmployees';
import { clearGenesisDraft, formatGenesisFileError, loadGenesisDraft, saveGenesisDraft, validateGenesisFiles, type GenesisPendingFile } from '@/lib/genesisDraft';
import { useT } from '@/lib/i18n';
import { buildRetryGenesisPayload, computeGenesisElapsedSec, EMPTY_DRAFT_FORM, extractDraftFormInit, getConvergeStepSchedule, getQuickHireStepSchedule, shouldMinimizeOnModalClose, shouldMinimizeOnStageBack, type DraftFormInit, type StartGenesisPayload } from './talentStudioStateHelpers';
import { buildFinalGenesisConfirmPayload, buildSkillNameMap, filterCuratedEmployees, getHiredPresetIds, type QuickHireInfo, type StudioView, type TalentStudioProps } from './talentStudioTypes';

const prefersReducedMotion = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

export function useTalentStudioState(props: TalentStudioProps) {
  const {
    variant, open, onClose, host, agents, skills, wsStatus, defaultWorkspacePath,
    genesisSession, onCreateCurated, onStartGenesis, onConfirmGenesis, onCancelGenesis, onMinimizeGenesis,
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
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);
  const [draftInitId, setDraftInitId] = useState('');
  const [draftForm, setDraftForm] = useState<DraftFormInit>(EMPTY_DRAFT_FORM);
  const [confirmSubmitted, setConfirmSubmitted] = useState(false);

  const refs = useRef({ lastReq: null as StartGenesisPayload | null, watchingGid: '', convergedGid: '', activeGid: '', convergeTimers: [] as number[], quickHireTimers: [] as number[] });

  const setDraftField = <K extends keyof DraftFormInit>(k: K) => (v: SetStateAction<DraftFormInit[K]>) =>
    setDraftForm((prev) => ({ ...prev, [k]: typeof v === 'function' ? (v as (cur: DraftFormInit[K]) => DraftFormInit[K])(prev[k]) : v }));
  const clearConvergeTimers = () => { for (const t of refs.current.convergeTimers) window.clearTimeout(t); refs.current.convergeTimers = []; refs.current.activeGid = ''; };
  const clearQuickHireTimers = () => { for (const t of refs.current.quickHireTimers) window.clearTimeout(t); refs.current.quickHireTimers = []; };
  const resetConvergeUi = () => { clearConvergeTimers(); refs.current.watchingGid = ''; setConvergingStep(0); };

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
    if (!saved || prompt) return;
    setPrompt(saved); setRestoredHint(true);
    const timer = window.setTimeout(() => setRestoredHint(false), 3000);
    return () => window.clearTimeout(timer);
  }, [open, hostId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (hostId) saveGenesisDraft(hostId, prompt, 'create'); }, [hostId, prompt]);

  useEffect(() => {
    if (!open || genesisSession?.minimized) { resetConvergeUi(); return; }
    if (!genesisSession) {
      resetConvergeUi();
      if (confirmSubmitted) { setConfirmSubmitted(false); setView('browse'); setDraftInitId(''); if (variant === 'modal') onClose(); }
      else if (view === 'genesis-stage' || view === 'genesis-review') setView('browse');
      return;
    }
    if (genesisSession.status === 'ready' || genesisSession.status === 'confirming') {
      if (genesisSession.draft && draftInitId !== genesisSession.genesisId) {
        setDraftInitId(genesisSession.genesisId);
        setDraftForm(extractDraftFormInit(genesisSession.draft));
      }
      if (genesisSession.status === 'ready' && refs.current.watchingGid === genesisSession.genesisId && refs.current.convergedGid !== genesisSession.genesisId) {
        refs.current.convergedGid = genesisSession.genesisId;
        clearConvergeTimers(); refs.current.activeGid = genesisSession.genesisId; setView('genesis-stage');
        const schedule = getConvergeStepSchedule(reducedMotion);
        setConvergingStep(schedule.initialStep);
        for (const s of schedule.steps) refs.current.convergeTimers.push(window.setTimeout(() => setConvergingStep(s.step), s.delayMs));
        refs.current.convergeTimers.push(window.setTimeout(() => { refs.current.activeGid = ''; setConvergingStep(0); setView('genesis-review'); }, schedule.finishDelayMs));
      } else if (refs.current.activeGid !== genesisSession.genesisId) setView('genesis-review');
    } else if (genesisSession.status === 'uploading' || genesisSession.status === 'running') {
      refs.current.watchingGid = genesisSession.genesisId; setView('genesis-stage');
    } else if (genesisSession.status === 'error') { resetConvergeUi(); setView('genesis-stage'); }
  }, [open, genesisSession, draftInitId, confirmSubmitted, variant, onClose, view, reducedMotion]);

  useEffect(() => {
    if (!open || view !== 'genesis-stage' || !genesisSession || genesisSession.status === 'error') return;
    const id = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [open, view, genesisSession]);

  const handleModalCloseRequest = () => {
    resetConvergeUi();
    if (shouldMinimizeOnModalClose(genesisSession)) { onMinimizeGenesis(); onClose(); return; }
    setView('browse'); setSelectedPreset(null); setQuickHireInfo(null); onClose();
  };
  useEffect(() => {
    if (variant !== 'modal' || !open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; if (cancelConfirmOpen) setCancelConfirmOpen(false); else handleModalCloseRequest(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const addIncomingFiles = (fileList: FileList | File[], target: 'create' | 'specialize') => {
    const incoming = Array.from(fileList).map((f) => ({ name: f.name, size: f.size, file: f }));
    if (incoming.length === 0) return;
    const isCreate = target === 'create';
    const { accepted, errors } = validateGenesisFiles(isCreate ? files : specializeFiles, incoming);
    if (accepted.length > 0) (isCreate ? setFiles : setSpecializeFiles)((prev) => [...prev, ...accepted]);
    (isCreate ? setFileError : setSpecializeFileError)(errors.length > 0 ? formatGenesisFileError(errors[0], locale) : '');
  };
  const launchGenesis = async (payload: StartGenesisPayload) => {
    setDismissedInProgressGid(''); clearConvergeTimers(); setConvergingStep(0);
    refs.current.lastReq = payload; setView('genesis-stage');
    await onStartGenesis(payload);
  };
  const handleStartCreateGenesis = async () => {
    if (!prereqReady || !readyEngine || (!prompt.trim() && files.length === 0)) return;
    setFileError(''); await launchGenesis({ mode: 'create', prompt: prompt.trim(), engine: readyEngine, locale, files });
  };
  const handleStartSpecialize = async () => {
    if (!prereqReady || !readyEngine || !selectedPreset || (!specializePrompt.trim() && specializeFiles.length === 0)) return;
    setSpecializeFileError(''); await launchGenesis({ mode: 'specialize', prompt: specializePrompt.trim(), engine: readyEngine, locale, basePreset: buildCuratedBasePresetInput(selectedPreset, locale), files: specializeFiles });
  };
  const handleRetryGenesis = async () => {
    const payload = buildRetryGenesisPayload({ cached: refs.current.lastReq, readyEngine, locale, sessionMode: genesisSession?.mode, sessionPrompt: genesisSession?.prompt, prompt, specializePrompt, files, specializeFiles, selectedPreset });
    if (!payload) { clearConvergeTimers(); setConvergingStep(0); setDismissedInProgressGid(''); setView('browse'); return; }
    await launchGenesis(payload);
  };
  const handleHirePresetDirect = (emp: CuratedEmployee) => {
    if (!prereqReady || !readyEngine) return;
    const copy = getCuratedEmployeeCopy(emp, locale);
    const uniqueName = resolveUniqueEmployeeName(copy.name, existingNames);
    setQuickHireInfo({ name: uniqueName, role: copy.role, grad: emp.grad, skillCount: emp.skillRefs.length, step: 1 }); setView('quick-onboarding');
    if (!onCreateCurated(uniqueName, copy.role, readyEngine, defaultWorkspacePath, buildCuratedEmployeeProfile(emp, locale), copy.greeting)) { setView('preset-detail'); setQuickHireInfo(null); return; }
    clearQuickHireTimers();
    const schedule = getQuickHireStepSchedule(prefersReducedMotion());
    for (const s of schedule.steps) refs.current.quickHireTimers.push(window.setTimeout(() => setQuickHireInfo((p) => (p ? { ...p, step: s.step } : null)), s.delayMs));
    refs.current.quickHireTimers.push(window.setTimeout(() => { setQuickHireInfo(null); setView('browse'); setSelectedPreset(null); if (variant === 'modal') onClose(); }, schedule.finishDelayMs));
  };
  const handleConfirmFinalHire = () => {
    if (!genesisSession) return;
    const payload = buildFinalGenesisConfirmPayload({ session: genesisSession, finalName: draftForm.name, finalRole: draftForm.role, finalGrad: draftForm.grad, finalSummary: draftForm.summary, finalInstructions: draftForm.instructions, finalOfficialIds: draftForm.officialIds, finalIncludeCustomSkill: draftForm.includeCustomSkill, readyEngine, defaultWorkspacePath });
    if (payload && onConfirmGenesis(payload)) { setConfirmSubmitted(true); if (hostId) clearGenesisDraft(hostId, 'create'); setPrompt(''); setFiles([]); setSpecializePrompt(''); setSpecializeFiles([]); }
  };
  const handleBackFromStage = () => {
    resetConvergeUi();
    if (shouldMinimizeOnStageBack(genesisSession)) { setDismissedInProgressGid(genesisSession!.genesisId); onMinimizeGenesis(); setView('browse'); return; }
    if (genesisSession?.status === 'error') onCancelGenesis(genesisSession.genesisId);
    setView('browse');
  };
  const handleConfirmCancelStage = () => { setCancelConfirmOpen(false); resetConvergeUi(); onCancelGenesis(genesisSession?.genesisId); setView('browse'); };
  const handleMinimizeStage = () => { resetConvergeUi(); onMinimizeGenesis(); if (variant === 'modal') onClose(); else setView('browse'); };

  const elapsedSec = computeGenesisElapsedSec(genesisSession, nowTick);
  const resolveSkillTitle = (id: string) => { const found = skillNameMap.get(id); return found ? (isZh ? found.zh : found.en) : id; };

  return {
    view, setView, category, setCategory, prompt, setPrompt, restoredHint, files, setFiles, fileError, setFileError,
    selectedPreset, setSelectedPreset, specializePrompt, setSpecializePrompt, specializeFiles, setSpecializeFiles,
    specializeFileError, setSpecializeFileError, quickHireInfo, cancelConfirmOpen, setCancelConfirmOpen,
    convergingStep, setConvergingStep, dismissedInProgressGid, setDismissedInProgressGid, reducedMotion,
    finalName: draftForm.name, setFinalName: setDraftField('name'), finalRole: draftForm.role, setFinalRole: setDraftField('role'),
    finalGrad: draftForm.grad, setFinalGrad: setDraftField('grad'), finalSummary: draftForm.summary, setFinalSummary: setDraftField('summary'),
    finalInstructions: draftForm.instructions, setFinalInstructions: setDraftField('instructions'),
    finalOfficialIds: draftForm.officialIds, setFinalOfficialIds: setDraftField('officialIds'),
    finalIncludeCustomSkill: draftForm.includeCustomSkill, setFinalIncludeCustomSkill: setDraftField('includeCustomSkill'),
    hostOnline, readyEngine, prereqReady, officialSkillOptions, hiredPresetIds, visiblePresets, elapsedSec,
    resolveSkillTitle, clearConvergeTimers, handleModalCloseRequest, addIncomingFiles,
    handleStartCreateGenesis, handleStartSpecialize, handleRetryGenesis, handleHirePresetDirect,
    handleConfirmFinalHire, handleBackFromStage, handleConfirmCancelStage, handleMinimizeStage,
  };
}
