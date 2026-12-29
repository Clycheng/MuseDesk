import { AlertTriangle, Bell, Loader2, Sparkles, Zap } from 'lucide-react';
import { AppleSelect } from '@/components/AppleSelect';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';
import {
  CRON_PRESETS,
  normalizeScheduleThreadId,
  resolveScheduleThreadLabel,
  SCHEDULE_TEMPLATES,
  validateClientCronMinInterval,
} from './scheduleHelpers';

export interface ScheduleEditorFormProps {
  editId: string;
  name: string;
  threadId: string;
  kind: 'cron' | 'once';
  cronExpr: string;
  runAtStr: string;
  prompt: string;
  enabled: boolean;
  fallbackEngine: boolean;
  notifyChannels: boolean;
  saving: boolean;
  scopedThreads: Thread[];
  agents: Agent[];
  onNameChange: (v: string) => void;
  onThreadIdChange: (v: string) => void;
  onKindChange: (v: 'cron' | 'once') => void;
  onCronExprChange: (v: string) => void;
  onRunAtStrChange: (v: string) => void;
  onPromptChange: (v: string) => void;
  onFallbackEngineChange: (v: boolean) => void;
  onNotifyChannelsChange: (v: boolean) => void;
  onApplyTemplate: (tpl: (typeof SCHEDULE_TEMPLATES)[number]) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

export function ScheduleEditorForm(props: ScheduleEditorFormProps) {
  const {
    editId, name, threadId, kind, cronExpr, runAtStr, prompt, enabled, fallbackEngine, notifyChannels,
    saving, scopedThreads, agents,
    onNameChange, onThreadIdChange, onKindChange, onCronExprChange, onRunAtStrChange, onPromptChange,
    onFallbackEngineChange, onNotifyChannelsChange, onApplyTemplate, onCancel, onSubmit,
  } = props;
  const { pick } = useT();

  const cronCheck = kind === 'cron' && enabled ? validateClientCronMinInterval(cronExpr) : { ok: true as const };
  const cronInvalid = !cronCheck.ok;
  const options = scopedThreads.map((t) => {
    const raw = (t.rawId || normalizeScheduleThreadId(t.id)).trim();
    return { value: raw, label: resolveScheduleThreadLabel(raw, scopedThreads, agents) };
  });
  const submitDisabled = saving || cronInvalid || !name.trim() || !threadId || !prompt.trim();

  return (
    <div className="space-y-4" data-testid="schedule-editor-form">
      {!editId && (
        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-[var(--ink-2)]">
            <Sparkles size={12} className="text-[var(--accent)]" />
            {pick('一键场景模板', 'Quick Templates')}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {SCHEDULE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.cronExpr + tpl.enName}
                type="button"
                onClick={() => onApplyTemplate(tpl)}
                className="rounded-2xl bg-[var(--fill-2)] p-2.5 text-left ring-1 ring-black/5 transition hover:bg-[var(--fill)] dark:ring-white/8"
              >
                <div className="text-xs font-bold text-[var(--ink)]">{pick(tpl.zhName, tpl.enName)}</div>
                <div className="mt-1 font-mono text-[10.5px] text-[var(--accent)]">{tpl.cronExpr}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('任务名称', 'Task Name')}</label>
          <input
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={pick('例如：每日早 9 点代码与服务巡检', 'e.g. Daily 9am Repo & Service Check')}
            className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 text-sm font-medium outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/8"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">
            {pick('当前空间执行对象（严格隔离）', 'Target in Current Workspace')}
          </label>
          <AppleSelect value={threadId} onChange={onThreadIdChange} options={options} />
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{pick('触发方式', 'Trigger Mode')}</label>
        <div className="mb-2.5 grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
          <button
            type="button"
            onClick={() => onKindChange('cron')}
            className={`h-8 rounded-lg text-xs font-semibold transition ${kind === 'cron' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}
          >
            {pick('周期定时 (Cron)', 'Recurring (Cron)')}
          </button>
          <button
            type="button"
            onClick={() => onKindChange('once')}
            className={`h-8 rounded-lg text-xs font-semibold transition ${kind === 'once' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}
          >
            {pick('一次性定时', 'One-Shot Timer')}
          </button>
        </div>

        {kind === 'cron' ? (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {CRON_PRESETS.map((p) => (
                <button
                  key={p.expr}
                  type="button"
                  onClick={() => onCronExprChange(p.expr)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    cronExpr.trim() === p.expr ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  {pick(p.zh, p.en)}
                </button>
              ))}
            </div>
            <input
              data-testid="schedule-cron-input"
              value={cronExpr}
              onChange={(e) => onCronExprChange(e.target.value)}
              placeholder="0 9 * * *"
              className={`h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none ring-1 focus:ring-2 ${
                cronInvalid ? 'ring-red-500/70 focus:ring-red-500' : 'ring-black/5 focus:ring-[var(--accent)] dark:ring-white/8'
              }`}
            />
            {cronInvalid ? (
              <div data-testid="schedule-cron-error" className="flex items-center gap-1.5 rounded-xl bg-red-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-red-600 dark:text-red-400">
                <AlertTriangle size={12} className="shrink-0" />
                <span>{cronCheck.error}</span>
              </div>
            ) : (
              <p className="text-[11px] text-[var(--ink-3)]">
                {pick('标准 5 位 Cron（分 时 日 月 星期，最小触发间隔 >= 5 分钟），如 0 9 * * 1-5。', 'Standard 5-field cron (minimum interval >= 5m), e.g. 0 9 * * 1-5.')}
              </p>
            )}
          </div>
        ) : (
          <input
            type="datetime-local"
            value={runAtStr}
            onChange={(e) => onRunAtStrChange(e.target.value)}
            className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/8"
          />
        )}
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('到点执行的指令', 'Task Prompt')}</label>
        <textarea
          rows={4}
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          placeholder={pick('写清楚希望 Agent 到点后帮你检查或完成什么任务…', 'Describe what the Agent should inspect, build, or report when triggered…')}
          className="w-full rounded-2xl bg-[var(--fill-2)] p-3 text-sm leading-relaxed outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/8"
        />
      </div>

      <div className="space-y-2 rounded-2xl bg-[var(--fill-2)] p-3.5">
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
            <Zap size={14} className="text-amber-500" />
            {pick('额度耗尽时自动切备用引擎执行', 'Auto-fallback to another engine when quota hits 0%')}
          </span>
          <input type="checkbox" checked={fallbackEngine} onChange={(e) => onFallbackEngineChange(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
        </label>
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
            <Bell size={14} className="text-emerald-500" />
            {pick('执行完成后自动推送结果到微信 / 飞书', 'Push completed report to WeChat / Feishu')}
          </span>
          <input type="checkbox" checked={notifyChannels} onChange={(e) => onNotifyChannelsChange(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
        </label>
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="h-9 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink-2)] hover:bg-[var(--fill-strong)]">
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          data-testid="schedule-save-btn"
          disabled={submitDisabled}
          onClick={onSubmit}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {saving && <Loader2 size={13} className="animate-spin" />}
          <span>{editId ? pick('保存修改', 'Save Changes') : pick('创建并启用', 'Create & Enable')}</span>
        </button>
      </div>
    </div>
  );
}
