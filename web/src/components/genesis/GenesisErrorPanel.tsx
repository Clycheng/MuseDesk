import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowUpCircle, Check, Clock, Copy, Loader2, Sparkles } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import { sanitizeGenesisErrorMessage, type GenesisErrorCategory } from './genesisStageHelpers';

export interface GenesisErrorPanelProps {
  errorCategory: GenesisErrorCategory | null;
  sessionMessage?: string;
  nodeVerLabel: string;
  canOnlineUpgrade: boolean;
  isSimple: boolean;
  reducedMotion: boolean;
  onRetry: () => void;
  onBackToBrowse: () => void;
  onOpenEngines: () => void;
  onOpenWizard: () => void;
  onTriggerNodeUpgrade?: () => void;
  onResumeInProgress: () => void;
  pick: (zh: string, en: string) => string;
}

const PRIMARY_BTN_CLASS =
  'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110';
const SECONDARY_BTN_CLASS =
  'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full border border-white/18 bg-white/10 px-4 text-xs font-semibold text-[#f8fafc] transition hover:bg-white/16';

export function GenesisErrorPanel({
  errorCategory,
  sessionMessage,
  nodeVerLabel,
  canOnlineUpgrade,
  isSimple,
  reducedMotion,
  onRetry,
  onBackToBrowse,
  onOpenEngines,
  onOpenWizard,
  onTriggerNodeUpgrade,
  onResumeInProgress,
  pick,
}: GenesisErrorPanelProps) {
  const [copiedUpgradeCmd, setCopiedUpgradeCmd] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyUpgradeCmd = () => {
    void copyTextWithFallback('musedesk-node upgrade').then((ok) => {
      if (!ok) return;
      setCopiedUpgradeCmd(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedUpgradeCmd(false);
      }, 1800);
    });
  };

  const cat: GenesisErrorCategory = errorCategory || 'generic';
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
              sessionMessage,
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
              : sanitizeGenesisErrorMessage(sessionMessage, fallbackGenericDesc);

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
              onClick={() => (onTriggerNodeUpgrade ? onTriggerNodeUpgrade() : onOpenWizard())}
              style={{ backgroundColor: 'var(--gen-primary-btn)' }}
              className={PRIMARY_BTN_CLASS}
            >
              <ArrowUpCircle size={14} />
              <span>{pick('一键升级本机助手', 'Upgrade Local Node')}</span>
            </button>
            <button type="button" onClick={onBackToBrowse} className={SECONDARY_BTN_CLASS}>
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
              className={PRIMARY_BTN_CLASS}
            >
              <Sparkles size={14} />
              <span>{pick('立即重试', 'Retry Creation')}</span>
            </button>
            {onTriggerNodeUpgrade ? (
              <button type="button" data-testid="genesis-upgrade-btn" onClick={onTriggerNodeUpgrade} className={SECONDARY_BTN_CLASS}>
                <ArrowUpCircle size={14} />
                <span>{pick('升级本机助手', 'Upgrade Local Node')}</span>
              </button>
            ) : (
              <button type="button" onClick={onBackToBrowse} className={SECONDARY_BTN_CLASS}>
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
              className={PRIMARY_BTN_CLASS}
            >
              <Sparkles size={14} />
              <span>{pick('立即重试', 'Retry Creation')}</span>
            </button>
            <button type="button" onClick={isSimple ? onBackToBrowse : onOpenEngines} className={SECONDARY_BTN_CLASS}>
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
              className={PRIMARY_BTN_CLASS}
            >
              <span>{isSimple ? pick('查看电脑连接', 'Check Computer') : pick('去配置引擎', 'Configure Engines')}</span>
            </button>
            <button type="button" onClick={onBackToBrowse} className={SECONDARY_BTN_CLASS}>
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
              className={PRIMARY_BTN_CLASS}
            >
              <span>{pick('查看进行中任务', 'View Active Creation')}</span>
            </button>
            <button type="button" onClick={onBackToBrowse} className={SECONDARY_BTN_CLASS}>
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
              className={PRIMARY_BTN_CLASS}
            >
              <Sparkles size={14} />
              <span>{pick('重试创生', 'Retry Creation')}</span>
            </button>
            {!isSimple && (
              <button type="button" data-testid="genesis-switch-engine-btn" onClick={onOpenEngines} className={SECONDARY_BTN_CLASS}>
                {pick('切换引擎', 'Switch Engine')}
              </button>
            )}
            <button type="button" onClick={onBackToBrowse} className={SECONDARY_BTN_CLASS}>
              {pick('返回修改描述', 'Edit Description')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
