import { AlertCircle, Check, Loader2, Plug, Terminal } from 'lucide-react';
import type { TestResultState } from '@/features/engines/engineFormHelpers';
import { useT } from '@/lib/i18n';

export interface EngineFormStatusBannersProps {
  category: 'api' | 'plugin_cli';
  formError: string | null;
  formTestState: TestResultState;
}

export function EngineFormStatusBanners({ category, formError, formTestState }: EngineFormStatusBannersProps) {
  const { pick } = useT();
  return (
    <>
      {formError && (
        <div
          role="alert"
          aria-live="polite"
          className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]"
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">{formError}</span>
        </div>
      )}
      {formTestState.status === 'ok' && (
        <div
          role="status"
          aria-live="polite"
          data-testid="engine-form-test-result"
          className="space-y-0.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]"
        >
          <div className="flex items-center gap-2">
            <Check size={14} strokeWidth={2.8} className="shrink-0" />
            <span>
              {category === 'plugin_cli'
                ? formTestState.version
                  ? pick(
                      `探活成功 · ${formTestState.version} · 耗时 ${formTestState.latencyMs ?? 0} ms`,
                      `Probe succeeded · ${formTestState.version} · ${formTestState.latencyMs ?? 0} ms`,
                    )
                  : pick(
                      `探活成功 · 已找到可执行命令 · 耗时 ${formTestState.latencyMs ?? 0} ms`,
                      `Probe succeeded · Binary found · ${formTestState.latencyMs ?? 0} ms`,
                    )
                : pick(
                    `连接成功 · 响应耗时 ${formTestState.latencyMs ?? 0} ms`,
                    `Connected · ${formTestState.latencyMs ?? 0} ms`,
                  )}
            </span>
          </div>
          {category === 'plugin_cli' && formTestState.resolvedPath && (
            <div className="break-all pl-5 font-mono text-[11px] opacity-90">
              {pick(`路径：${formTestState.resolvedPath}`, `Path: ${formTestState.resolvedPath}`)}
            </div>
          )}
        </div>
      )}
      {formTestState.status === 'error' && (
        <div
          role="alert"
          aria-live="polite"
          data-testid="engine-form-test-result"
          className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]"
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">
            {category === 'plugin_cli'
              ? pick(`探活失败：${formTestState.error}`, `Probe failed: ${formTestState.error}`)
              : pick(`连接失败：${formTestState.error}`, `Connection failed: ${formTestState.error}`)}
          </span>
        </div>
      )}
    </>
  );
}

export interface EngineFormFooterProps {
  category: 'api' | 'plugin_cli';
  editing: boolean;
  hostOnline: boolean;
  saving: boolean;
  testStatus: TestResultState['status'];
  onTest: () => void;
  onCancel: () => void;
  onSave: () => void;
}

export function EngineFormFooter({
  category, editing, hostOnline, saving, testStatus, onTest, onCancel, onSave,
}: EngineFormFooterProps) {
  const { pick } = useT();
  const isTesting = testStatus === 'testing';
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3 sm:px-5">
      <button
        type="button"
        data-testid="engine-form-test-btn"
        disabled={!hostOnline || isTesting || saving}
        onClick={onTest}
        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold whitespace-nowrap text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45"
      >
        {isTesting ? (
          <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
        ) : category === 'plugin_cli' ? (
          <Terminal size={13} className="text-[#0f766e] dark:text-[#5eead4]" />
        ) : (
          <Plug size={13} className="text-[var(--accent)]" />
        )}
        <span>
          {isTesting
            ? category === 'plugin_cli' ? pick('探活中…', 'Probing…') : pick('测试中…', 'Testing…')
            : category === 'plugin_cli' ? pick('测试探活', 'Test Probe') : pick('测试连接', 'Test Connection')}
        </span>
      </button>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={onCancel}
          className="h-9 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold whitespace-nowrap text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45"
        >
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          data-testid="engine-form-save-btn"
          disabled={!hostOnline || saving}
          onClick={onSave}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0071e3] px-4 text-xs font-semibold whitespace-nowrap text-white shadow-[0_8px_18px_-8px_rgba(0,113,227,0.55)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0066cc]"
        >
          {saving && <Loader2 size={13} className="animate-spin" />}
          <span>{editing ? pick('保存修改', 'Save Changes') : pick('保存并启用', 'Save & Enable')}</span>
        </button>
      </div>
    </div>
  );
}
