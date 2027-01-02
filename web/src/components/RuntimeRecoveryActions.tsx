import { Loader2 } from 'lucide-react';
import type { RecoveryPickFn, RuntimeRecoveryAction, RuntimeRecoveryBannerMode } from './runtimeRecoveryBannerHelpers';

export interface RuntimeRecoveryActionsProps {
  mode: Exclude<RuntimeRecoveryBannerMode, 'none'>;
  actions: string[];
  disabled: boolean;
  submittingAction: RuntimeRecoveryAction | null;
  pick: RecoveryPickFn;
  onTriggerAction: (action: RuntimeRecoveryAction) => void;
}

const PRIMARY_BTN =
  'inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto dark:bg-[#0068d6]';
const SECONDARY_BTN =
  'inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto';

export function RuntimeRecoveryActions({
  mode, actions, disabled, submittingAction, pick, onTriggerAction,
}: RuntimeRecoveryActionsProps) {
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row-reverse sm:flex-wrap sm:items-center sm:justify-start">
      {mode !== 'stalled' ? (
        <>
          {actions.includes('continue') && (
            <button type="button" data-testid="runtime-recovery-continue-btn" disabled={disabled} onClick={() => onTriggerAction('continue')} className={PRIMARY_BTN}>
              {submittingAction === 'continue' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
              <span>{pick('确认继续执行', 'Continue')}</span>
            </button>
          )}
          {actions.includes('skip') && (
            <button type="button" data-testid="runtime-recovery-skip-btn" disabled={disabled} onClick={() => onTriggerAction('skip')} className={SECONDARY_BTN}>
              {submittingAction === 'skip' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
              <span>{pick('跳过当前步', 'Skip Step')}</span>
            </button>
          )}
          {actions.includes('stop') && (
            <button type="button" data-testid="runtime-recovery-stop-btn" disabled={disabled} onClick={() => onTriggerAction('stop')} className={SECONDARY_BTN}>
              {submittingAction === 'stop' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
              <span>{pick('到此停止', 'Stop')}</span>
            </button>
          )}
        </>
      ) : (
        <>
          <button type="button" data-testid="runtime-stall-clear-btn" disabled={disabled} onClick={() => onTriggerAction('clear_stall')} className={PRIMARY_BTN}>
            {submittingAction === 'clear_stall' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
            <span>{pick('解除挂起并继续', 'Clear Stall & Resume')}</span>
          </button>
          <button type="button" data-testid="runtime-stall-stop-btn" disabled={disabled} onClick={() => onTriggerAction('stop')} className={SECONDARY_BTN}>
            {submittingAction === 'stop' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
            <span>{pick('到此停止', 'Stop')}</span>
          </button>
        </>
      )}
    </div>
  );
}
