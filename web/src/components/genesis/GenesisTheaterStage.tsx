import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Shield } from 'lucide-react';
import { getCuratedEmployeeCopy, type CuratedEmployee } from '@/lib/curatedEmployees';
import type { GenesisPendingFile } from '@/lib/genesisDraft';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Host } from '@/types/musedesk';
import { GenesisArtifactSlots } from './GenesisArtifactSlots';
import { GenesisAstralCore } from './GenesisAstralCore';
import { GenesisErrorPanel } from './GenesisErrorPanel';
import { GenesisParticleCanvas } from './GenesisParticleCanvas';
import { deriveGenesisStageState, resolveNarrativePool } from './GenesisStageConstants';
import { computeAsymptoticProgress, extractIntentKeywords, resolveStageAuroraPalette } from './genesisStageHelpers';

export interface GenesisTheaterStageProps {
  session?: GenesisSessionView;
  prompt: string;
  pendingFiles: GenesisPendingFile[];
  selectedPreset: CuratedEmployee | null;
  host: Host | null;
  uiMode: UIMode;
  variant: 'embedded' | 'modal';
  convergingStep: 0 | 1 | 2 | 3 | 4;
  elapsedSec: number;
  reducedMotion: boolean;
  cancelConfirmOpen: boolean;
  canOnlineUpgrade: boolean;
  dismissedInProgressGid: string;
  onRequestCancel: () => void;
  onConfirmCancel: () => void;
  onDismissCancel: () => void;
  onMinimize: () => void;
  onRetry: () => void;
  onBackToBrowse: () => void;
  onOpenEngines: () => void;
  onOpenWizard: () => void;
  onTriggerNodeUpgrade?: () => void;
  onResumeInProgress: () => void;
  resolveSkillTitle: (id: string) => string;
}

export function GenesisTheaterStage({
  session,
  prompt,
  pendingFiles,
  selectedPreset,
  host,
  uiMode,
  convergingStep,
  elapsedSec,
  reducedMotion,
  cancelConfirmOpen,
  canOnlineUpgrade,
  dismissedInProgressGid,
  onRequestCancel,
  onConfirmCancel,
  onDismissCancel,
  onMinimize,
  onRetry,
  onBackToBrowse,
  onOpenEngines,
  onOpenWizard,
  onTriggerNodeUpgrade,
  onResumeInProgress,
  resolveSkillTitle,
}: GenesisTheaterStageProps) {
  const { pick, locale } = useT();
  const isSimple = uiMode === 'simple';
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 640 : false));
  const [narrativeIdx, setNarrativeIdx] = useState(0);
  const [shockwaveKey, setShockwaveKey] = useState(0);
  const prevIdentityLockedRef = useRef(false);
  const maxProgressRef = useRef<{ gid: string; value: number }>({ gid: '', value: 0 });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const derived = deriveGenesisStageState(session, dismissedInProgressGid, convergingStep, pick);
  const { isSpec, act, isError, errorCategory, slot3Done, slot1State, slot2State, slot3State, activeTrackKey, phase, tracks, stageHeadline } =
    derived;

  const presetCopy = useMemo(
    () => (selectedPreset ? getCuratedEmployeeCopy(selectedPreset, locale) : null),
    [selectedPreset, locale],
  );

  const identityData = session?.identity || session?.draft;
  const identityLocked = Boolean(
    identityData?.name || (isSpec && (presetCopy?.name || session?.basePresetName)) || convergingStep >= 1,
  );
  const coreName = identityData?.name || (isSpec ? presetCopy?.name || session?.basePresetName || 'AI' : 'AI');
  const coreGrad =
    typeof identityData?.grad === 'number'
      ? identityData.grad
      : isSpec && selectedPreset
        ? selectedPreset.grad
        : undefined;

  useEffect(() => {
    if (identityLocked && !prevIdentityLockedRef.current && !reducedMotion) {
      setShockwaveKey((k) => k + 1);
    }
    prevIdentityLockedRef.current = identityLocked;
  }, [identityLocked, reducedMotion]);

  useEffect(() => {
    if (isError || convergingStep > 0) return;
    const id = window.setInterval(() => setNarrativeIdx((v) => v + 1), 2400);
    return () => window.clearInterval(id);
  }, [isError, convergingStep]);

  const rawProgress = computeAsymptoticProgress({
    rawProgress: session?.progress ?? (session?.status === 'uploading' ? 6 : 10),
    act,
    elapsedMs: elapsedSec * 1000,
    mode: isSpec ? 'specialize' : 'create',
    convergingStep,
  });

  const gid = session?.genesisId || 'pending';
  if (maxProgressRef.current.gid !== gid) {
    maxProgressRef.current = { gid, value: rawProgress };
  } else if (rawProgress > maxProgressRef.current.value) {
    maxProgressRef.current.value = rawProgress;
  }
  const displayProgress = convergingStep >= 4 ? 100 : maxProgressRef.current.value;
  const litTicks = Math.round((displayProgress / 100) * 60);
  const palette = resolveStageAuroraPalette(act, isError, identityLocked ? coreGrad : undefined);

  const fileNames = useMemo(() => {
    const names = pendingFiles.map((f) => f.name);
    return names.length === 0 && session?.files?.length ? session.files.map((f) => f.fileName) : names;
  }, [pendingFiles, session?.files]);

  const intentKeywords = useMemo(
    () => extractIntentKeywords(prompt || session?.prompt || '', fileNames, isMobile ? 3 : 5),
    [prompt, session?.prompt, fileNames, isMobile],
  );

  const narrativePool = useMemo(() => resolveNarrativePool(isSpec, activeTrackKey, pick), [activeTrackKey, isSpec, pick]);
  const currentNarrative = narrativePool[narrativeIdx % narrativePool.length];
  const nodeVerLabel = host?.nodeVersion
    ? host.nodeVersion.startsWith('v')
      ? host.nodeVersion
      : `v${host.nodeVersion}`
    : pick('旧版本', 'Legacy');

  return (
    <div data-testid="genesis-stage" data-genesis-act={act} aria-live="polite" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          {tracks.map((tr, i) => {
            const active = tr.key === activeTrackKey && !isError;
            return (
              <div key={tr.key} className="flex items-center gap-1.5 text-xs">
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold ${
                    tr.done
                      ? 'bg-emerald-500 text-white'
                      : active
                        ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]'
                        : 'bg-[var(--fill)] text-[var(--ink-3)]'
                  }`}
                >
                  {tr.done ? <Check size={11} strokeWidth={3} /> : i + 1}
                </span>
                <span
                  className={`${
                    active ? 'inline' : 'hidden sm:inline'
                  } truncate ${active || tr.done ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-3)]'}`}
                >
                  {tr.label}
                </span>
                {i < tracks.length - 1 && <span className="h-px w-2.5 bg-[var(--sep)] sm:mx-0.5 sm:w-4" />}
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {!isError && (
            <button
              type="button"
              data-testid="genesis-bg-btn"
              onClick={onMinimize}
              className="inline-flex h-8 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold whitespace-nowrap text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
            >
              {isMobile ? pick('后台继续', 'Background') : pick('后台继续创生', 'Continue in Background')}
            </button>
          )}
          <button
            type="button"
            data-testid="genesis-cancel-btn"
            onClick={onRequestCancel}
            className="inline-flex h-8 items-center rounded-full bg-red-500/10 px-3 text-xs font-semibold whitespace-nowrap text-red-600 transition hover:bg-red-500/18 dark:text-red-400"
          >
            {isMobile ? pick('取消', 'Cancel') : pick('取消创生', 'Cancel')}
          </button>
        </div>
      </div>

      {cancelConfirmOpen && (
        <div className="rounded-2xl border border-amber-500/30 bg-[#fef3c7] p-4 text-xs text-[#92400e] dark:border-amber-400/25 dark:bg-[#2e2412] dark:text-[#fcd34d]">
          <div className="font-bold">{pick('取消本次创生？', 'Cancel creation?')}</div>
          <p className="mt-1 leading-relaxed">
            {pick(
              '取消后会立即停止本机分析并清理临时资料，不会创建多余员工或文件。',
              'Local analysis will stop immediately and temporary files will be cleaned up.',
            )}
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={onDismissCancel}
              className="h-8 rounded-full bg-black/8 px-3.5 font-semibold text-[#92400e] dark:bg-white/10 dark:text-[#fcd34d]"
            >
              {pick('继续创生', 'Keep Going')}
            </button>
            <button
              type="button"
              data-testid="genesis-confirm-cancel"
              onClick={onConfirmCancel}
              className="h-8 rounded-full bg-red-600 px-3.5 font-semibold text-white"
            >
              {pick('确认取消', 'Confirm Cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="genesis-theater relative overflow-hidden rounded-[26px] px-3.5 py-5 sm:px-6 sm:py-6">
        <div
          aria-hidden="true"
          style={{ backgroundColor: palette.blobA, transition: 'background-color 900ms cubic-bezier(0.22, 1, 0.36, 1)' }}
          className={`genesis-aurora-a pointer-events-none absolute -top-20 -left-16 h-64 w-64 rounded-full opacity-28 blur-[72px] ${
            isError ? 'genesis-paused' : ''
          }`}
        />
        <div
          aria-hidden="true"
          style={{ backgroundColor: palette.blobB, transition: 'background-color 900ms cubic-bezier(0.22, 1, 0.36, 1)' }}
          className={`genesis-aurora-b pointer-events-none absolute -right-16 -bottom-24 h-72 w-72 rounded-full opacity-24 blur-[80px] ${
            isError ? 'genesis-paused' : ''
          }`}
        />

        <GenesisParticleCanvas active={!isError} accentColor={palette.ring} reducedMotion={reducedMotion} isMobile={isMobile} />

        <div className="relative z-10 flex items-center justify-between gap-2 text-[11.5px]">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[#cbd5e1]">
            <Shield size={12} className="shrink-0 text-emerald-400" aria-hidden="true" />
            <span className="truncate">
              {pick('本地引擎实时锻造 · 资料不出本机', 'Crafted locally · Files never leave your computer')}
            </span>
          </span>
          {!isError && (
            <span
              aria-hidden="true"
              className="shrink-0 rounded-full border border-white/12 bg-white/8 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#cbd5e1]"
            >
              {String(elapsedSec).padStart(2, '0')}s
            </span>
          )}
        </div>

        {isError ? (
          <GenesisErrorPanel
            errorCategory={errorCategory}
            sessionMessage={session?.message}
            nodeVerLabel={nodeVerLabel}
            canOnlineUpgrade={canOnlineUpgrade}
            isSimple={isSimple}
            reducedMotion={reducedMotion}
            onRetry={onRetry}
            onBackToBrowse={onBackToBrowse}
            onOpenEngines={onOpenEngines}
            onOpenWizard={onOpenWizard}
            onTriggerNodeUpgrade={onTriggerNodeUpgrade}
            onResumeInProgress={onResumeInProgress}
            pick={pick}
          />
        ) : (
          <div className="relative z-10 mt-3 flex flex-col items-center text-center">
            <GenesisAstralCore
              phase={phase}
              identityLocked={identityLocked}
              coreName={coreName}
              coreGrad={coreGrad}
              shockwaveKey={shockwaveKey}
              litTicks={litTicks}
              displayProgress={displayProgress}
              palette={palette}
              intentKeywords={intentKeywords}
              stageHeadline={stageHeadline}
              currentNarrative={currentNarrative}
              isMobile={isMobile}
              reducedMotion={reducedMotion}
            />
            <GenesisArtifactSlots
              session={session}
              presetCopy={presetCopy}
              isSpec={isSpec}
              isMobile={isMobile}
              reducedMotion={reducedMotion}
              slot1State={slot1State}
              slot2State={slot2State}
              slot3State={slot3State}
              slot3Done={slot3Done}
              resolveSkillTitle={resolveSkillTitle}
              pick={pick}
            />
          </div>
        )}
      </div>
    </div>
  );
}
