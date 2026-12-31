import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowUpCircle, Check, Clock, Copy, Loader2, Sparkles } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import {
  buildGenesisErrorViewModel,
  type GenesisErrorActionKey,
  type GenesisErrorIconKind,
} from './genesisErrorPanelModel';
import type { GenesisErrorCategory } from './genesisStageHelpers';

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

function renderHeaderIcon(kind: GenesisErrorIconKind, reducedMotion: boolean) {
  if (kind === 'upgrade') return <ArrowUpCircle size={28} className="text-amber-300" />;
  if (kind === 'clock') return <Clock size={28} className="text-amber-300" />;
  if (kind === 'sparkles') return <Sparkles size={28} className="text-amber-300" />;
  if (kind === 'loader') return <Loader2 size={28} className={reducedMotion ? 'text-sky-300' : 'animate-spin text-sky-300'} />;
  return <AlertCircle size={28} className="text-amber-300" />;
}

export function GenesisErrorPanel(props: GenesisErrorPanelProps) {
  const {
    errorCategory, sessionMessage, nodeVerLabel, canOnlineUpgrade, isSimple, reducedMotion,
    onRetry, onBackToBrowse, onOpenEngines, onOpenWizard, onTriggerNodeUpgrade, onResumeInProgress, pick,
  } = props;
  const [copiedUpgradeCmd, setCopiedUpgradeCmd] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => { if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current); }, []);

  const handleCopyUpgradeCmd = () => {
    void copyTextWithFallback('musedesk-node upgrade').then((ok) => {
      if (!ok) return;
      setCopiedUpgradeCmd(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => { copyTimerRef.current = null; setCopiedUpgradeCmd(false); }, 1800);
    });
  };

  const vm = buildGenesisErrorViewModel({
    errorCategory, sessionMessage, nodeVerLabel, canOnlineUpgrade, isSimple,
    hasUpgradeHandler: Boolean(onTriggerNodeUpgrade), pick,
  });

  const actionHandlers: Record<GenesisErrorActionKey, () => void> = {
    upgrade: () => (onTriggerNodeUpgrade ? onTriggerNodeUpgrade() : onOpenWizard()),
    retry: onRetry,
    back: onBackToBrowse,
    engines: onOpenEngines,
    wizard: onOpenWizard,
    resume: onResumeInProgress,
  };

  return (
    <div
      data-testid="genesis-error-card"
      data-error-category={vm.cat}
      className="relative z-10 mx-auto my-3 w-full max-w-[520px] rounded-2xl border border-amber-400/25 bg-black/35 p-5 text-center backdrop-blur-md"
    >
      <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-500/15">
        {renderHeaderIcon(vm.iconKind, reducedMotion)}
      </div>
      <h3 className="mt-3 text-base font-bold text-[#f8fafc]">{vm.title}</h3>

      {vm.versionBadge && (
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-500/15 px-3 py-1 font-mono text-xs font-semibold text-amber-200">
          {vm.versionBadge}
        </div>
      )}

      <p className="mt-2.5 text-xs leading-relaxed text-[#e2e8f0]/85">{vm.body}</p>

      {vm.showCliUpgradeCmd && (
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
        {vm.actions.map((action, idx) => (
          <button
            key={`${action.key}-${idx}`}
            type="button"
            data-testid={action.testId}
            onClick={actionHandlers[action.key]}
            style={action.variant === 'primary' ? { backgroundColor: 'var(--gen-primary-btn)' } : undefined}
            className={action.variant === 'primary' ? PRIMARY_BTN_CLASS : SECONDARY_BTN_CLASS}
          >
            {action.icon === 'upgrade' && <ArrowUpCircle size={14} />}
            {action.icon === 'sparkles' && <Sparkles size={14} />}
            <span>{action.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
