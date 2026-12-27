import { AlertCircle, Loader2, PauseCircle, Zap } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import type { WorkflowGateMode } from '@/types/musedesk';

export function WorkflowCadenceFooter({
  name,
  setName,
  placeholder,
  gateMode,
  setGateMode,
  hasReviewStepInCurrent,
  activeStepCount,
  createError,
  err,
  creating,
  canCreateAutomated,
  wsStatus,
  missingAutoHireCount,
  clearErrors,
  onClose,
  onSubmit,
}: {
  name: string;
  setName: (v: string) => void;
  placeholder: string;
  gateMode: WorkflowGateMode;
  setGateMode: (m: WorkflowGateMode) => void;
  hasReviewStepInCurrent: boolean;
  activeStepCount: number;
  createError: string | null;
  err: string;
  creating: boolean;
  canCreateAutomated: boolean;
  wsStatus: WsConnectionStatus;
  missingAutoHireCount: number;
  clearErrors: () => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const { pick } = useT();

  return (
    <>
      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">
          {pick('群名（可选，留空默认使用模板名）', 'Group Name (optional)')}
        </label>
        <input
          value={name}
          onChange={(e) => {
            clearErrors();
            setName(e.target.value);
          }}
          placeholder={placeholder}
          className="h-10.5 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
      </div>

      <div>
        <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">{pick('控盘节奏', 'Approval Pace')}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            data-testid="workflow-gate-checkpoint"
            onClick={() => {
              clearErrors();
              setGateMode('checkpoint');
            }}
            className={`cursor-pointer rounded-2xl border p-3 text-left transition ${
              gateMode === 'checkpoint'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50 ring-1 ring-[var(--accent)]/25'
                : 'border-[var(--sep)] bg-[var(--fill-2)]/60 hover:bg-[var(--fill-2)]'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--ink)]">
                <PauseCircle size={14} className="text-[var(--accent)]" />
                {pick('关键节点等我拍板', 'Pause at Each Step')}
              </span>
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                {pick('推荐', 'Recommended')}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-[var(--ink-2)]">
              {pick('每步出成果后暂停等你确认，更稳更可控', 'Review each milestone before handoff')}
            </p>
          </button>

          <button
            type="button"
            data-testid="workflow-gate-auto"
            onClick={() => {
              clearErrors();
              setGateMode('auto');
            }}
            className={`cursor-pointer rounded-2xl border p-3 text-left transition ${
              gateMode === 'auto'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50 ring-1 ring-[var(--accent)]/25'
                : 'border-[var(--sep)] bg-[var(--fill-2)]/60 hover:bg-[var(--fill-2)]'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--ink)]">
                <Zap size={14} className="text-amber-600 dark:text-amber-400" />
                {pick('全程自动跑完', 'Run Automatically')}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-[var(--ink-2)]">
              {pick('一路自动交棒到终稿，仅质检超限时请你拍板', 'Hand off step-by-step to the final deliverable')}
            </p>
          </button>
        </div>
      </div>

      <div data-testid="workflow-cost-preview" className="rounded-xl bg-[var(--fill-2)]/80 px-3 py-2 text-[11.5px] text-[var(--ink-2)]">
        {hasReviewStepInCurrent
          ? pick(
              `共 ${activeStepCount} 步 · 质检最多自动打回 2 次 · 运行中随时发消息可插话纠偏`,
              `${activeStepCount} steps · Up to 2 review revisions · Send a message anytime to steer`,
            )
          : pick(
              `共 ${activeStepCount} 步 · 按顺序接力交付 · 运行中随时发消息可插话纠偏`,
              `${activeStepCount} steps · Sequential handoff · Send a message anytime to steer`,
            )}
      </div>

      <div className="sticky bottom-0 space-y-2.5 border-t border-[var(--sep)] bg-[var(--surface-solid)] pt-3">
        {(createError || err) && (
          <div
            data-testid="create-group-error"
            role="alert"
            className="flex items-start gap-2 rounded-2xl border border-red-500/30 bg-[#fef2f2] px-3.5 py-2.5 text-left text-xs leading-relaxed text-[#991b1b] dark:border-red-500/30 dark:bg-[#2f1517] dark:text-[#fca5a5]"
          >
            <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">{createError || err}</span>
          </div>
        )}
        <div className="flex gap-2.5">
          <button
            type="button"
            disabled={creating}
            onClick={onClose}
            className="h-10.5 flex-1 cursor-pointer rounded-full bg-[var(--fill)] text-sm font-semibold disabled:opacity-45"
          >
            {pick('取消', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={!canCreateAutomated}
            onClick={onSubmit}
            className="inline-flex h-10.5 flex-[1.4] cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
          >
            {creating && <Loader2 size={15} className="animate-spin" />}
            {creating
              ? pick('组建中…', 'Creating…')
              : wsStatus !== 'connected'
                ? pick('连接电脑中…', 'Connecting…')
                : missingAutoHireCount > 0
                  ? pick(`组建项目群并入职 ${missingAutoHireCount} 人`, `Create Group & Hire ${missingAutoHireCount}`)
                  : pick('组建项目群', 'Create Project Group')}
          </button>
        </div>
      </div>
    </>
  );
}
