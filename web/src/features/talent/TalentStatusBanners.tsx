import { AlertCircle, Check, CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { QuickHireInfo } from './talentStudioTypes';

export function TalentPrereqBanner({
  prereqReady,
  hostOnline,
  isNonOwner = false,
  variant,
  onClose,
  onOpenWizard,
  onOpenEngines,
}: {
  prereqReady: boolean;
  hostOnline: boolean;
  isNonOwner?: boolean;
  variant: 'embedded' | 'modal';
  onClose: () => void;
  onOpenWizard: () => void;
  onOpenEngines: () => void;
}) {
  const { pick } = useT();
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
            ? pick('你的电脑当前未在线，暂时无法发起创生或雇佣。', 'Your computer is offline. Connect it to hire or create an AI employee.')
            : isNonOwner
              ? pick('当前独立隔离区尚未分配可用的代理 API 引擎，请联系主机拥有者开启兼容 API 引擎。', 'No proxy API engine is enabled for this isolated workspace yet. Contact the host owner.')
              : pick('还没有就绪的 AI 模型引擎，配置好即可现场创生 AI 员工。', 'No AI model engine is ready yet. Configure one to create AI employees locally.')}
        </span>
      </div>
      {!isNonOwner && (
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
      )}
    </div>
  );
}

export function TalentRecoveryBanner({
  genesisSession,
  onResume,
}: {
  genesisSession?: GenesisSessionView;
  onResume: (isReady: boolean) => void;
}) {
  const { pick } = useT();
  if (!genesisSession) return null;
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
              : pick(`当前有一位 AI 员工正在创生中（第 ${step}/3 幕）`, `An AI employee is currently being created (Step ${step}/3)`)}
        </span>
      </div>
      <button
        type="button"
        data-testid="genesis-resume-btn"
        onClick={() => onResume(isReady)}
        className="inline-flex h-7.5 items-center rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white dark:bg-[#0068d6]"
      >
        {isReady ? pick('去确认上岗', 'Review & Hire') : pick('查看创生进度', 'View Progress')}
      </button>
    </div>
  );
}

export function TalentQuickOnboardingCard({ info }: { info: QuickHireInfo | null }) {
  const { pick } = useT();
  if (!info) return null;
  const steps = [
    { idx: 1, label: pick('建立员工档案与工作规程', 'Saving profile & guidelines') },
    { idx: 2, label: pick(`装配 ${info.skillCount} 项官方专业技能`, `Equipping ${info.skillCount} official skills`) },
    { idx: 3, label: pick('准备报到与单聊对话', 'Opening direct chat') },
  ];
  return (
    <div className="flex min-h-[380px] flex-col items-center justify-center py-6">
      <div
        data-testid="quick-onboarding-card"
        aria-live="polite"
        className="w-full max-w-[400px] rounded-[26px] border border-[var(--sep)] bg-[var(--surface-solid)] p-6 text-center shadow-lg"
      >
        {info.step === 4 && (
          <div className="mb-3 inline-flex items-center gap-1 rounded-full bg-emerald-500/14 px-3 py-1 text-xs font-semibold text-[#065f46] dark:text-[#6ee7b7]">
            <CheckCircle2 size={13} />
            <span>{pick('已就位', 'Ready')}</span>
          </div>
        )}
        <div className="flex justify-center">
          <AgentAvatar name={info.name} grad={info.grad} size={64} />
        </div>
        <div className="mt-3 flex items-center justify-center gap-1.5">
          <h3 className="text-lg font-bold text-[var(--ink)]">{info.name}</h3>
          <AIBadge />
        </div>
        <p className="mt-0.5 text-xs font-medium text-[var(--ink-2)]">{info.role}</p>

        <div className="mt-5 space-y-2.5 text-left">
          {steps.map((st) => {
            const done = info.step > st.idx;
            const active = info.step === st.idx;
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
}
