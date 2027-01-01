import type { RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import { ArgsArrayEditor } from '@/features/engines/ArgsArrayEditor';
import { ACCENT_SWATCHES, type EngineFormDraft } from '@/features/engines/engineFormHelpers';
import { useT } from '@/lib/i18n';
import type { PublicCustomEngineConfig } from '@/types/musedesk';
import { countActivePluginCliEnvVars, getSavedPluginCliEnvKeys } from './pluginCliEnvHelpers';
import { PluginCliEnvVarsEditor } from './PluginCliEnvVarsEditor';

export interface PluginCliAdvancedSectionProps {
  draft: EngineFormDraft;
  editingEngine: PublicCustomEngineConfig | null;
  slugValid: boolean;
  slugConflict: boolean;
  advancedOpen: boolean;
  advancedSectionRef: RefObject<HTMLDivElement | null>;
  onUpdateDraft: (patch: Partial<EngineFormDraft>) => void;
  onToggleAdvanced: () => void;
}

export function PluginCliAdvancedSection({
  draft, editingEngine, slugValid, slugConflict, advancedOpen, advancedSectionRef, onUpdateDraft, onToggleAdvanced,
}: PluginCliAdvancedSectionProps) {
  const { pick } = useT();
  const savedEnvKeys = getSavedPluginCliEnvKeys(editingEngine);
  const activeEnvCount = countActivePluginCliEnvVars(savedEnvKeys, draft);

  return (
    <div ref={advancedSectionRef} className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/50 px-3.5 py-2.5">
      <button
        type="button" data-testid="plugin-cli-advanced-toggle" onClick={onToggleAdvanced}
        className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-2)]"
      >
        <span className="flex items-center gap-1.5 truncate">
          {editingEngine?.envVarMissing && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />}
          <span className="truncate">
            {pick(
              `高级设置（超时 ${draft.cliTimeoutSec || '300'}s · ${activeEnvCount} 个环境变量 · 续聊与版本参数）`,
              `Advanced (Timeout ${draft.cliTimeoutSec || '300'}s · ${activeEnvCount} env vars · Resume & Version)`,
            )}
          </span>
        </span>
        <ChevronDown size={14} className={`shrink-0 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
      </button>

      {advancedOpen && (
        <div className="mt-3 space-y-4 border-t border-[var(--sep)] pt-3">
          <PluginCliEnvVarsEditor
            draft={draft}
            savedEnvKeys={savedEnvKeys}
            envVarMissing={editingEngine?.envVarMissing}
            onUpdateDraft={onUpdateDraft}
          />

          <div>
            <ArgsArrayEditor
              label={pick('续聊参数数组（可选）', 'Resume Args (Optional)')}
              items={draft.cliResumeArgs} onChange={(cliResumeArgs) => onUpdateDraft({ cliResumeArgs })}
              maxItems={32} placeholder={pick('例如：--resume 或 {{session_id}}', 'e.g. --resume or {{session_id}}')}
              listTestId="plugin-cli-resume-args" addLabel={pick('添加参数', 'Add Arg')} limitLabel={pick('最多 32 项参数', 'Up to 32 arguments')}
              removeAriaLabel={(idx) => pick(`删除续聊参数 ${idx + 1}`, `Remove resume arg ${idx + 1}`)}
            />
            <p className="mt-1 text-[11px] text-[var(--ink-2)]">
              {pick('捕获原生 session_id 后使用此参数续聊；留空则每轮携带最新三层记忆。', 'Used when a native session_id is captured; leave blank to carry 3-layer memory each turn.')}
            </p>
          </div>

          <div>
            <ArgsArrayEditor
              label={pick('版本探活参数', 'Version Probe Args')}
              items={draft.cliVersionArgs} onChange={(cliVersionArgs) => onUpdateDraft({ cliVersionArgs })}
              maxItems={16} placeholder="--version" listTestId="plugin-cli-version-args"
              addLabel={pick('添加参数', 'Add Arg')} limitLabel={pick('最多 16 项参数', 'Up to 16 arguments')}
              removeAriaLabel={(idx) => pick(`删除探活参数 ${idx + 1}`, `Remove version arg ${idx + 1}`)}
            />
            <p className="mt-1 text-[11px] text-[var(--ink-2)]">
              {pick('用于检测命令和「测试探活」，默认 --version，不发起计费请求。', 'Used for detection and Test Probe (default --version; never triggers billable model calls).')}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('单轮超时（秒）', 'Turn Timeout (seconds)')}</label>
              <input
                data-testid="plugin-cli-timeout-input" type="number" min={15} max={1800} value={draft.cliTimeoutSec}
                onChange={(e) => onUpdateDraft({ cliTimeoutSec: e.target.value })}
                className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
              />
              <p className="mt-1 text-[11px] text-[var(--ink-2)]">
                {pick('超时后自动终止整个子进程树并结束本轮（15–1800 秒）。', 'Terminates the entire child process tree on timeout (15–1800 s).')}
              </p>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('引擎标识 (ID)', 'Engine ID')}</label>
              <input
                value={draft.slug} readOnly={Boolean(editingEngine)}
                onChange={(e) => onUpdateDraft({ slug: e.target.value.toLowerCase() })}
                className={`h-9 w-full rounded-xl px-3 font-mono text-xs outline-none ${
                  editingEngine
                    ? 'cursor-not-allowed bg-[var(--fill)] text-[var(--ink-2)]'
                    : 'bg-[var(--surface-solid)] ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10'
                }`}
              />
              {!editingEngine && (!slugValid || slugConflict) && (
                <p className="mt-1 text-[11px] text-[#b91c1c] dark:text-[#fca5a5]">
                  {slugConflict
                    ? pick('该引擎标识已被使用，请换一个', 'This engine ID is already taken')
                    : pick('仅支持小写字母、数字、连字符和下划线，且不能与内置引擎重名', 'Use lowercase letters, numbers, hyphens, or underscores; cannot match built-in IDs')}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('上下文窗口 (Tokens)', 'Context Window (Tokens)')}</label>
              <input
                type="number" min={4096} max={2000000} value={draft.contextWindow}
                onChange={(e) => onUpdateDraft({ contextWindow: e.target.value })}
                className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
              />
            </div>
            <div>
              <div className="mb-1.5 text-[11px] font-semibold text-[var(--ink-2)]">{pick('主题色', 'Accent Color')}</div>
              <div className="flex items-center gap-2 pt-1">
                {ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex} type="button" aria-label={hex} aria-pressed={draft.accentColor === hex}
                    onClick={() => onUpdateDraft({ accentColor: hex })}
                    className={`h-6 w-6 rounded-full transition ${
                      draft.accentColor === hex ? 'scale-110 ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-[var(--surface-solid)]' : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
