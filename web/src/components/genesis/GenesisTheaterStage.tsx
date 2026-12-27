import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowUpCircle,
  Check,
  Clock,
  Copy,
  Loader2,
  Shield,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { getCuratedEmployeeCopy, type CuratedEmployee } from '@/lib/curatedEmployees';
import type { GenesisPendingFile } from '@/lib/genesisDraft';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Host } from '@/types/musedesk';
import { AgentAvatar } from '@/components/Avatar';
import { GenesisParticleCanvas } from './GenesisParticleCanvas';
import {
  classifyGenesisError,
  computeAsymptoticProgress,
  extractIntentKeywords,
  resolveStageAuroraPalette,
  sanitizeGenesisErrorMessage,
} from './genesisStageHelpers';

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

const KEYWORD_ORIGINS_DESKTOP: ReadonlyArray<{ x: string; y: string; left: string; top: string; delay: string }> = [
  { x: '-110px', y: '-36px', left: '12%', top: '18%', delay: '0s' },
  { x: '112px', y: '-34px', left: '70%', top: '16%', delay: '0.65s' },
  { x: '-128px', y: '18px', left: '8%', top: '52%', delay: '1.3s' },
  { x: '124px', y: '20px', left: '74%', top: '54%', delay: '1.95s' },
  { x: '-30px', y: '-64px', left: '42%', top: '8%', delay: '2.55s' },
];

const KEYWORD_ORIGINS_MOBILE: ReadonlyArray<{ x: string; y: string; left: string; top: string; delay: string }> = [
  { x: '-74px', y: '-26px', left: '6%', top: '14%', delay: '0s' },
  { x: '76px', y: '-24px', left: '64%', top: '14%', delay: '0.9s' },
  { x: '-68px', y: '24px', left: '8%', top: '62%', delay: '1.8s' },
];

const BEZEL_TICKS = Array.from({ length: 60 }, (_, idx) => {
  const angleDeg = idx * 6 - 90;
  const rad = (angleDeg * Math.PI) / 180;
  const isMajor = idx % 5 === 0;
  const rInner = isMajor ? 79 : 82;
  const rOuter = 88;
  return {
    idx,
    isMajor,
    x1: 100 + Math.cos(rad) * rInner,
    y1: 100 + Math.sin(rad) * rInner,
    x2: 100 + Math.cos(rad) * rOuter,
    y2: 100 + Math.sin(rad) * rOuter,
  };
});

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
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );
  const [narrativeIdx, setNarrativeIdx] = useState(0);
  const [skillPreviewExpanded, setSkillPreviewExpanded] = useState(false);
  const [copiedUpgradeCmd, setCopiedUpgradeCmd] = useState(false);
  const [shockwaveKey, setShockwaveKey] = useState(0);
  const prevIdentityLockedRef = useRef(false);
  const maxProgressRef = useRef<{ gid: string; value: number }>({ gid: '', value: 0 });
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isSpec = session?.mode === 'specialize';
  const act = session?.act || (isSpec ? 'act2_skills' : 'act1_identity');
  const isError = Boolean(
    session &&
      (session.status === 'error' ||
        (session.errorCode === 'genesis_in_progress' && dismissedInProgressGid !== session.genesisId)),
  );
  const errorCategory = isError ? classifyGenesisError(session?.errorCode) : null;

  const presetCopy = useMemo(
    () => (selectedPreset ? getCuratedEmployeeCopy(selectedPreset, locale) : null),
    [selectedPreset, locale],
  );

  const identityData = session?.identity || session?.draft;
  const identityLocked = Boolean(
    identityData?.name || (isSpec && (presetCopy?.name || session?.basePresetName)) || convergingStep >= 1,
  );
  const coreName =
    identityData?.name ||
    (isSpec ? presetCopy?.name || session?.basePresetName || 'AI' : 'AI');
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

  // 2.4s soft micro-narrative rotation during active genesis
  useEffect(() => {
    if (isError || convergingStep > 0) return;
    const id = window.setInterval(() => {
      setNarrativeIdx((v) => v + 1);
    }, 2400);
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
    if (names.length === 0 && session?.files?.length) {
      return session.files.map((f) => f.fileName);
    }
    return names;
  }, [pendingFiles, session?.files]);

  const intentKeywords = useMemo(
    () => extractIntentKeywords(prompt || session?.prompt || '', fileNames, isMobile ? 3 : 5),
    [prompt, session?.prompt, fileNames, isMobile],
  );

  // Slot states (respecting both live events and Convergence Sequence steps)
  const slot1Done = Boolean(
    isSpec || session?.act1Done || session?.identity || convergingStep >= 1,
  );
  const slot2Done = Boolean(
    session?.act2Done ||
      session?.customSkill ||
      (session?.matchedOfficialSkillIds && session.matchedOfficialSkillIds.length > 0) ||
      convergingStep >= 2,
  );
  const slot3Done = Boolean(
    session?.act3Done || session?.rehearsal || convergingStep >= 3,
  );

  const slot1State: 'pending' | 'active' | 'done' = slot1Done ? 'done' : 'active';
  const slot2State: 'pending' | 'active' | 'done' = slot2Done
    ? 'done'
    : slot1Done || act === 'act2_skills'
      ? 'active'
      : 'pending';
  const slot3State: 'pending' | 'active' | 'done' = slot3Done
    ? 'done'
    : slot2Done || act === 'act3_rehearsal'
      ? 'active'
      : 'pending';

  const tracks = isSpec
    ? [
        { key: 'act1_identity', label: pick('继承精选基因', 'Base Profile'), done: true },
        {
          key: 'act2_skills',
          label: pick('吸收业务与锻造技能', 'Custom Training'),
          done: slot2Done,
        },
        { key: 'act4_ready', label: pick('定妆上岗', 'Ready'), done: convergingStep >= 4 },
      ]
    : [
        { key: 'act1_identity', label: pick('凝聚身份', 'Identity'), done: slot1Done },
        { key: 'act2_skills', label: pick('锻造技能', 'Skills'), done: slot2Done },
        { key: 'act3_rehearsal', label: pick('实战演练', 'Rehearsal'), done: slot3Done },
        { key: 'act4_ready', label: pick('定妆上岗', 'Ready'), done: convergingStep >= 4 },
      ];

  const activeTrackKey =
    convergingStep >= 4
      ? 'act4_ready'
      : convergingStep === 3
        ? 'act3_rehearsal'
        : convergingStep === 2
          ? 'act2_skills'
          : act;

  const phase = isError
    ? 'error'
    : convergingStep >= 4
      ? 'act4_ready'
      : session?.status === 'uploading'
        ? 'uploading'
        : activeTrackKey;

  const stageHeadline = isSpec
    ? pick('吸收业务规则 · 锻造专属技能', 'Absorbing Your Rules · Crafting Custom Skill')
    : activeTrackKey === 'act1_identity'
      ? pick('凝聚身份与工作红线', 'Distilling Identity & Core Rules')
      : activeTrackKey === 'act2_skills'
        ? pick('研读资料与锻造技能', 'Studying Files & Forging Skills')
        : pick('闭门实战演练与补强', 'Pre-Hire Rehearsal & Tightening');

  const narrativePool = useMemo(() => {
    if (activeTrackKey === 'act1_identity') {
      return [
        pick('正在提炼岗位定位与核心判断标准…', 'Shaping role focus and decision standards…'),
        pick('正在确立 3 条不可逾越的工作红线…', 'Locking in 3 core working rules…'),
      ];
    }
    if (activeTrackKey === 'act2_skills' || isSpec) {
      return [
        pick('正在梳理本地资料要点并匹配官方专业技能…', 'Reviewing local files and matching official skills…'),
        pick('正在编写归属该员工的专属纯文本技能…', 'Writing an exclusive text-only skill…'),
      ];
    }
    return [
      pick('正在模拟典型业务场景检验盲区…', 'Testing edge cases in a pre-hire rehearsal…'),
      pick('正在补强遗漏细节，准备定妆揭幕…', 'Reinforcing rules for final reveal…'),
    ];
  }, [activeTrackKey, isSpec, pick]);

  const currentNarrative = narrativePool[narrativeIdx % narrativePool.length];
  const nodeVerLabel = host?.nodeVersion
    ? host.nodeVersion.startsWith('v')
      ? host.nodeVersion
      : `v${host.nodeVersion}`
    : pick('旧版本', 'Legacy');

  const handleCopyUpgradeCmd = () => {
    void copyTextWithFallback('musedesk-node upgrade').then((ok) => {
      if (!ok) return;
      setCopiedUpgradeCmd(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedUpgradeCmd(false);
      }, 1800);
    });
  };

  const renderSlot1 = () => {
    const redLines = session?.identity?.redLines || session?.draft?.redLines || presetCopy?.redLines || [];
    const name = session?.identity?.name || session?.draft?.name || (isSpec ? presetCopy?.name || session?.basePresetName : '');
    const role = session?.identity?.role || session?.draft?.role || (isSpec ? presetCopy?.role : '');

    return (
      <div
        data-testid="genesis-slot-identity"
        data-state={slot1State}
        style={{
          background: 'var(--gen-glass-card)',
          borderColor: slot1State === 'done' ? 'rgba(52, 211, 153, 0.34)' : 'var(--gen-glass-border)',
        }}
        className="rounded-2xl border p-3.5 text-left transition-colors duration-300"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
            {slot1State === 'done' ? (
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/25 text-emerald-300">
                <Check size={10} strokeWidth={3} />
              </span>
            ) : (
              <span className="inline-flex h-2 w-2 rounded-full bg-sky-400" />
            )}
            <span>{isSpec ? pick('已继承基因与资料', 'Base Profile & Files') : pick('身份与红线', 'Identity & Rules')}</span>
          </div>
        </div>
        <div className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-[#e2e8f0]/85">
          {name ? (
            <div className="truncate font-semibold text-[#f8fafc]">
              {name}
              {role ? <span className="font-normal text-[#cbd5e1]"> · {role}</span> : null}
            </div>
          ) : (
            <div className="text-[#94a3b8]">{pick('正在凝聚岗位身份与原则…', 'Shaping role identity & rules…')}</div>
          )}
          {redLines.slice(0, 3).map((line, i) => (
            <div key={i} className="flex items-start gap-1.5">
              <span className="shrink-0 font-mono text-[10.5px] font-bold text-sky-300">0{i + 1}</span>
              <span className="line-clamp-1">{line}</span>
            </div>
          ))}
          {isSpec && session?.files && session.files.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-1">
              {session.files.slice(0, 3).map((f) => (
                <span
                  key={f.fileId}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-[#e2e8f0]"
                >
                  <Check size={10} className="shrink-0 text-emerald-300" />
                  <span className="truncate">{f.fileName}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderSlot2 = () => {
    const officialIds =
      session?.matchedOfficialSkillIds || session?.draft?.matchedOfficialSkillIds || [];
    const customSkill = session?.customSkill || session?.draft?.customSkill;
    const collapsedMobile = isMobile && slot2State === 'pending';

    return (
      <div
        data-testid="genesis-slot-skills"
        data-state={slot2State}
        style={{
          background: 'var(--gen-glass-card)',
          borderColor: slot2State === 'done' ? 'rgba(56, 189, 248, 0.36)' : 'var(--gen-glass-border)',
        }}
        className={`rounded-2xl border text-left transition-colors duration-300 ${
          collapsedMobile ? 'flex h-9 items-center justify-between px-3' : 'p-3.5'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
            {slot2State === 'done' ? (
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/25 text-emerald-300">
                <Check size={10} strokeWidth={3} />
              </span>
            ) : slot2State === 'active' ? (
              <Loader2 size={12} className={reducedMotion ? 'text-sky-300' : 'animate-spin text-sky-300'} />
            ) : (
              <span className="inline-flex h-2 w-2 rounded-full bg-white/25" />
            )}
            <span>{pick('技能芯片矩阵', 'Skill Matrix')}</span>
          </div>
          {collapsedMobile && (
            <span className="text-[11px] text-[#94a3b8]">{pick('待锻造', 'Pending')}</span>
          )}
        </div>
        {!collapsedMobile && (
          <div className="mt-2 space-y-2 text-[11.5px]">
            {officialIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {officialIds.slice(0, 4).map((id, idx) => (
                  <motion.span
                    key={id}
                    initial={reducedMotion ? false : { opacity: 0, scale: 0.86 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={reducedMotion ? { duration: 0 } : { ...APPLE_SPRING, delay: idx * 0.08 }}
                    className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-200 ring-1 ring-sky-400/30"
                  >
                    <Sparkles size={10} className="shrink-0" />
                    <span className="max-w-[120px] truncate">{resolveSkillTitle(id)}</span>
                  </motion.span>
                ))}
              </div>
            )}
            {customSkill ? (
              <div className="rounded-xl border border-amber-300/25 bg-amber-400/10 px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-amber-200">
                    ★ {customSkill.displayName}
                  </span>
                  {customSkill.markdown && (
                    <button
                      type="button"
                      onClick={() => setSkillPreviewExpanded((v) => !v)}
                      className="shrink-0 text-[10.5px] font-semibold text-sky-300 hover:underline"
                    >
                      {skillPreviewExpanded ? pick('收起', 'Hide') : pick('大纲', 'Outline')}
                    </button>
                  )}
                </div>
                {skillPreviewExpanded && customSkill.markdown && (
                  <pre className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap font-sans text-[10.5px] leading-relaxed text-[#e2e8f0]/80">
                    {customSkill.markdown}
                  </pre>
                )}
              </div>
            ) : officialIds.length === 0 ? (
              <div className="text-[#94a3b8]">
                {pick('等待匹配官方技能与专属能力…', 'Matching official & custom skills…')}
              </div>
            ) : null}
          </div>
        )}
      </div>
    );
  };

  const renderSlot3 = () => {
    const rehearsal = session?.rehearsal || session?.draft?.rehearsal;
    const collapsedMobile = isMobile && slot3State === 'pending';

    return (
      <div
        data-testid="genesis-slot-rehearsal"
        data-state={slot3State}
        style={{
          background: 'var(--gen-glass-card)',
          borderColor: slot3State === 'done' ? 'rgba(52, 211, 153, 0.36)' : 'var(--gen-glass-border)',
        }}
        className={`rounded-2xl border text-left transition-colors duration-300 ${
          collapsedMobile ? 'flex h-9 items-center justify-between px-3' : 'p-3.5'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
            {slot3State === 'done' ? (
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/25 text-emerald-300">
                <ShieldCheck size={11} />
              </span>
            ) : slot3State === 'active' ? (
              <Loader2 size={12} className={reducedMotion ? 'text-emerald-300' : 'animate-spin text-emerald-300'} />
            ) : (
              <span className="inline-flex h-2 w-2 rounded-full bg-white/25" />
            )}
            <span>{pick('岗前演练封印', 'Rehearsal Seal')}</span>
          </div>
          {collapsedMobile && (
            <span className="text-[11px] text-[#94a3b8]">{pick('待检验', 'Pending')}</span>
          )}
        </div>
        {!collapsedMobile && (
          <div className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-[#e2e8f0]/85">
            {rehearsal ? (
              <>
                <div className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                  <ShieldCheck size={11} />
                  <span>{pick('已通过岗前检验', 'Pre-Hire Check Passed')}</span>
                </div>
                {rehearsal.challenge && (
                  <div className="line-clamp-1 text-[#cbd5e1]">{rehearsal.challenge}</div>
                )}
                {rehearsal.reinforcedRule && (
                  <div className="line-clamp-2 text-emerald-200/95">{rehearsal.reinforcedRule}</div>
                )}
              </>
            ) : slot3Done ? (
              <div className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                <ShieldCheck size={11} />
                <span>{pick('已通过岗前检验', 'Pre-Hire Check Passed')}</span>
              </div>
            ) : (
              <div className="text-[#94a3b8]">
                {pick('等待实战考题检验与盲区补强…', 'Waiting for pre-hire scenario check…')}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderErrorCard = () => {
    const cat = errorCategory || 'generic';
    const iconEl =
      cat === 'upgrade_required' ? (
        <ArrowUpCircle size={28} className="text-amber-300" />
      ) : cat === 'start_timeout' || cat === 'stalled' ? (
        <Clock size={28} className="text-amber-300" />
      ) : cat === 'no_ready_engine' ? (
        <Sparkles size={28} className="text-amber-300" />
      ) : cat === 'in_progress' ? (
        <Loader2 size={28} className={reducedMotion ? 'text-sky-300' : 'animate-spin text-sky-300'} />
      ) : (
        <AlertCircle size={28} className="text-amber-300" />
      );

    const title =
      cat === 'upgrade_required'
        ? pick('本机助手版本偏低', 'Local Node Needs an Update')
        : cat === 'start_timeout'
          ? pick('电脑端暂未响应创生请求', 'Computer Did Not Respond in Time')
          : cat === 'stalled'
            ? pick('本机 AI 引擎响应超时', 'Local AI Engine Timed Out')
            : cat === 'no_ready_engine'
              ? pick('还没有就绪的 AI 服务', 'No Ready AI Service')
              : cat === 'in_progress'
                ? pick('已有创生任务正在进行', 'Creation Already in Progress')
                : pick('本次创生未能完成', 'Creation Did Not Finish');

    const fallbackGenericDesc = pick(
      '本机创生过程中遇到异常，你填写的岗位描述和资料已完整保留。',
      'Local creation hit an error. Your description and attached files are safely kept.',
    );

    const body =
      cat === 'upgrade_required'
        ? pick(
            '新版支持极速创生与专属技能锻造，一键在线热升级约 15 秒，历史记录与员工数据保持不变。',
            'The latest version enables fast local creation and custom skills. Online upgrade takes ~15s with all history preserved.',
          )
        : cat === 'start_timeout'
          ? pick(
              '12 秒内未收到电脑端启动确认，可能是本机版本偏旧或网络瞬断。你填写的描述和资料已完整保留。',
              'No startup confirmation from your computer within 12s. Your node may be outdated or briefly disconnected; your draft is kept.',
            )
          : cat === 'stalled'
            ? sanitizeGenesisErrorMessage(
                session?.message,
                pick(
                  '当前本机模型响应较慢或正忙，你填写的岗位描述和本地资料草稿已完整保留。',
                  'Your local model took too long or is busy. Your description and attached files are safely kept.',
                ),
              )
            : cat === 'no_ready_engine'
              ? pick(
                  '这台电脑尚未配置可用模型，完成登录后即可回来继续创生。',
                  'This computer does not have a ready AI model yet. Sign in or configure one, then return to continue.',
                )
              : cat === 'in_progress'
                ? pick(
                    '这台电脑正在为另一位 AI 员工锻造能力，你可以直接回到进行中的舞台查看进度。',
                    'This computer is already crafting another AI employee. You can return to the active stage to watch progress.',
                  )
                : sanitizeGenesisErrorMessage(session?.message, fallbackGenericDesc);

    return (
      <div
        data-testid="genesis-error-card"
        data-error-category={cat}
        className="relative z-10 mx-auto my-3 w-full max-w-[520px] rounded-2xl border border-amber-400/25 bg-black/35 p-5 text-center backdrop-blur-md"
      >
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-500/15">
          {iconEl}
        </div>
        <h3 className="mt-3 text-base font-bold text-[#f8fafc]">{title}</h3>

        {cat === 'upgrade_required' && (
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-500/15 px-3 py-1 font-mono text-xs font-semibold text-amber-200">
            {pick(`当前 ${nodeVerLabel} → 需要 v0.6.0+`, `Current ${nodeVerLabel} → Requires v0.6.0+`)}
          </div>
        )}

        <p className="mt-2.5 text-xs leading-relaxed text-[#e2e8f0]/85">{body}</p>

        {cat === 'upgrade_required' && !canOnlineUpgrade && !isSimple && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-left font-mono text-xs text-[#f8fafc]">
            <span className="truncate">musedesk-node upgrade</span>
            <button
              type="button"
              onClick={handleCopyUpgradeCmd}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/12 px-2 py-1 font-sans text-[11px] font-semibold text-[#f8fafc] hover:bg-white/20"
            >
              {copiedUpgradeCmd ? <Check size={12} /> : <Copy size={12} />}
              <span>{copiedUpgradeCmd ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
            </button>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          {cat === 'upgrade_required' && (
            <>
              <button
                type="button"
                data-testid="genesis-upgrade-btn"
                onClick={() => {
                  if (onTriggerNodeUpgrade) onTriggerNodeUpgrade();
                  else onOpenWizard();
                }}
                style={{ backgroundColor: 'var(--gen-primary-btn)' }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <ArrowUpCircle size={14} />
                <span>{pick('一键升级本机助手', 'Upgrade Local Node')}</span>
              </button>
              <button
                type="button"
                onClick={onBackToBrowse}
                className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16"
              >
                {pick('返回寻人桌面', 'Back to Talent Studio')}
              </button>
            </>
          )}

          {cat === 'start_timeout' && (
            <>
              <button
                type="button"
                data-testid="genesis-retry-btn"
                onClick={onRetry}
                style={{ backgroundColor: 'var(--gen-primary-btn)' }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <Sparkles size={14} />
                <span>{pick('立即重试', 'Retry Creation')}</span>
              </button>
              {onTriggerNodeUpgrade ? (
                <button
                  type="button"
                  data-testid="genesis-upgrade-btn"
                  onClick={onTriggerNodeUpgrade}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16"
                >
                  <ArrowUpCircle size={14} />
                  <span>{pick('升级本机助手', 'Upgrade Local Node')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onBackToBrowse}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16"
                >
                  {pick('返回修改描述', 'Edit Description')}
                </button>
              )}
            </>
          )}

          {cat === 'stalled' && (
            <>
              <button
                type="button"
                data-testid="genesis-retry-btn"
                onClick={onRetry}
                style={{ backgroundColor: 'var(--gen-primary-btn)' }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <Sparkles size={14} />
                <span>{pick('立即重试', 'Retry Creation')}</span>
              </button>
              <button
                type="button"
                onClick={isSimple ? onBackToBrowse : onOpenEngines}
                className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16"
              >
                {isSimple ? pick('返回修改描述', 'Edit Description') : pick('切换引擎', 'Switch Engine')}
              </button>
            </>
          )}

          {cat === 'no_ready_engine' && (
            <>
              <button
                type="button"
                onClick={isSimple ? onOpenWizard : onOpenEngines}
                style={{ backgroundColor: 'var(--gen-primary-btn)' }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <span>{isSimple ? pick('查看电脑连接', 'Check Computer') : pick('去配置引擎', 'Configure Engines')}</span>
              </button>
              <button
                type="button"
                onClick={onBackToBrowse}
                className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16"
              >
                {pick('返回寻人桌面', 'Back to Talent Studio')}
              </button>
            </>
          )}

          {cat === 'in_progress' && (
            <>
              <button
                type="button"
                data-testid="genesis-resume-btn"
                onClick={onResumeInProgress}
                style={{ backgroundColor: 'var(--gen-primary-btn)' }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <span>{pick('查看进行中任务', 'View Active Creation')}</span>
              </button>
              <button
                type="button"
                onClick={onBackToBrowse}
                className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16"
              >
                {pick('返回寻人桌面', 'Back to Talent Studio')}
              </button>
            </>
          )}

          {cat === 'generic' && (
            <>
              <button
                type="button"
                data-testid="genesis-retry-btn"
                onClick={onRetry}
                style={{ backgroundColor: 'var(--gen-primary-btn)' }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <Sparkles size={14} />
                <span>{pick('重试创生', 'Retry Creation')}</span>
              </button>
              {!isSimple && (
                <button
                  type="button"
                  data-testid="genesis-switch-engine-btn"
                  onClick={onOpenEngines}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16"
                >
                  {pick('切换引擎', 'Switch Engine')}
                </button>
              )}
              <button
                type="button"
                onClick={onBackToBrowse}
                className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16"
              >
                {pick('返回修改描述', 'Edit Description')}
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  const kwOrigins = isMobile ? KEYWORD_ORIGINS_MOBILE : KEYWORD_ORIGINS_DESKTOP;

  return (
    <div
      data-testid="genesis-stage"
      data-genesis-act={act}
      aria-live="polite"
      className="space-y-4"
    >
      {/* Top Track + Controls */}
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
                {i < tracks.length - 1 && (
                  <span className="h-px w-2.5 bg-[var(--sep)] sm:mx-0.5 sm:w-4" />
                )}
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

      {/* Inline Cancel Confirmation */}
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

      {/* Obsidian Optical Atelier Theater Canvas */}
      <div className="genesis-theater relative overflow-hidden rounded-[26px] px-3.5 py-5 sm:px-6 sm:py-6">
        {/* Dual Liquid Aurora Blobs */}
        <div
          aria-hidden="true"
          style={{
            backgroundColor: palette.blobA,
            transition: 'background-color 900ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className={`genesis-aurora-a pointer-events-none absolute -top-20 -left-16 h-64 w-64 rounded-full opacity-28 blur-[72px] ${
            isError ? 'genesis-paused' : ''
          }`}
        />
        <div
          aria-hidden="true"
          style={{
            backgroundColor: palette.blobB,
            transition: 'background-color 900ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className={`genesis-aurora-b pointer-events-none absolute -right-16 -bottom-24 h-72 w-72 rounded-full opacity-24 blur-[80px] ${
            isError ? 'genesis-paused' : ''
          }`}
        />

        {/* Lightweight Inward Stardust Canvas */}
        <GenesisParticleCanvas
          active={!isError}
          accentColor={palette.ring}
          reducedMotion={reducedMotion}
          isMobile={isMobile}
        />

        {/* Theater Top Bar */}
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
          renderErrorCard()
        ) : (
          <div className="relative z-10 mt-3 flex flex-col items-center text-center">
            {/* Astral Core + 0.2s Local Intent Keyword Stream */}
            <div className="relative flex w-full items-center justify-center py-2">
              {intentKeywords.length > 0 && (
                <div
                  data-testid="genesis-keyword-stream"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden"
                >
                  {intentKeywords.map((kw, idx) => {
                    const slot = kwOrigins[idx % kwOrigins.length];
                    return (
                      <span
                        key={`${kw}-${idx}`}
                        style={
                          {
                            left: slot.left,
                            top: slot.top,
                            '--kw-x': slot.x,
                            '--kw-y': slot.y,
                            animationDelay: slot.delay,
                          } as React.CSSProperties
                        }
                        className={`${
                          reducedMotion ? 'opacity-70' : 'genesis-kw-pill'
                        } absolute max-w-[110px] truncate rounded-full border border-white/16 bg-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-[#e2e8f0] backdrop-blur-sm sm:max-w-[140px]`}
                      >
                        {kw}
                      </span>
                    );
                  })}
                </div>
              )}

              <div
                data-testid="genesis-astral-core"
                data-phase={phase}
                data-identity-locked={identityLocked ? 'true' : 'false'}
                className="relative flex h-[144px] w-[144px] items-center justify-center sm:h-[188px] sm:w-[188px]"
              >
                {/* One-shot identity morph shockwave */}
                {shockwaveKey > 0 && !reducedMotion && (
                  <span
                    key={shockwaveKey}
                    aria-hidden="true"
                    style={{ borderColor: palette.ring }}
                    className="genesis-shockwave pointer-events-none absolute h-24 w-24 rounded-full border-2"
                  />
                )}

                <svg
                  viewBox="0 0 200 200"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                >
                  {/* 60-Tick Optical Bezel */}
                  <g>
                    {BEZEL_TICKS.map((t) => {
                      const lit = t.idx < litTicks;
                      return (
                        <line
                          key={t.idx}
                          x1={t.x1}
                          y1={t.y1}
                          x2={t.x2}
                          y2={t.y2}
                          stroke={lit ? palette.ring : 'var(--gen-tick-idle)'}
                          strokeWidth={t.isMajor ? 2 : 1.25}
                          strokeLinecap="round"
                          style={{
                            opacity: lit ? 0.95 : 0.45,
                            transition: 'opacity 380ms cubic-bezier(0.22, 1, 0.36, 1), stroke 380ms ease',
                          }}
                        />
                      );
                    })}
                  </g>

                  {/* Outer Ring (CW 22s) */}
                  <g className="genesis-ring-cw">
                    <circle
                      cx="100"
                      cy="100"
                      r="70"
                      fill="none"
                      stroke={palette.ring}
                      strokeOpacity="0.28"
                      strokeWidth="1.2"
                      strokeDasharray="18 10 4 10"
                    />
                  </g>

                  {/* Middle Ring (CCW 11s) */}
                  <g className="genesis-ring-mid-ccw">
                    <circle
                      cx="100"
                      cy="100"
                      r="58"
                      fill="none"
                      stroke={palette.blobB}
                      strokeOpacity="0.45"
                      strokeWidth="1.5"
                      strokeDasharray="46 22 14 22"
                      strokeLinecap="round"
                    />
                  </g>

                  {/* Inner Comet Orbit (CW 6.5s) */}
                  <g className="genesis-ring-comet-cw">
                    <circle
                      cx="100"
                      cy="100"
                      r="47"
                      fill="none"
                      stroke={palette.ring}
                      strokeOpacity="0.22"
                      strokeWidth="1"
                    />
                    <circle cx="100" cy="53" r="3" fill={palette.ring} />
                  </g>
                </svg>

                {/* Center Starlight -> Real Employee Avatar Morph */}
                <div className="relative z-10 flex items-center justify-center">
                  {identityLocked ? (
                    <motion.div
                      initial={reducedMotion ? false : { scale: 0.72, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={reducedMotion ? { duration: 0.1 } : APPLE_SPRING}
                      className="rounded-full ring-2 ring-white/25 shadow-[0_0_28px_rgba(96,165,250,0.45)]"
                    >
                      <AgentAvatar
                        name={coreName}
                        grad={typeof coreGrad === 'number' ? coreGrad : 0}
                        size={isMobile ? 58 : 70}
                      />
                    </motion.div>
                  ) : (
                    <span
                      style={{
                        background: `radial-gradient(circle, ${palette.ring}33 0%, rgba(255,255,255,0.06) 70%)`,
                      }}
                      className="inline-flex h-16 w-16 items-center justify-center rounded-full border border-white/15 text-sky-200 sm:h-18 sm:w-18"
                    >
                      <Sparkles size={26} />
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Stage Headline + Micro-Narrative + Asymptotic Progress Bar */}
            <h3 className="mt-1 text-[16px] font-bold tracking-tight text-[#f8fafc] sm:text-[18px]">
              {stageHeadline}
            </h3>
            <p className="mt-1 min-h-[20px] max-w-[460px] text-xs leading-relaxed text-[#e2e8f0]/80">
              {currentNarrative}
            </p>

            <div className="mt-3 flex w-full max-w-[420px] items-center gap-2.5">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/12">
                <div
                  style={{
                    width: `${displayProgress}%`,
                    background: `linear-gradient(90deg, ${palette.blobA}, ${palette.ring})`,
                    transition: 'width 420ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                  className="h-full rounded-full"
                />
              </div>
              <span className="w-9 text-right font-mono text-[11px] font-semibold tabular-nums text-[#cbd5e1]">
                {displayProgress}%
              </span>
            </div>

            {/* Real-time Artifact Dock (3-col create / 2-col specialize / compact stack on mobile) */}
            <div
              data-testid="genesis-artifact-dock"
              className={`mt-5 grid w-full gap-2.5 ${
                isSpec ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-3'
              }`}
            >
              {renderSlot1()}
              {renderSlot2()}
              {!isSpec && renderSlot3()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
