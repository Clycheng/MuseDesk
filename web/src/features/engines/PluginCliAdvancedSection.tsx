import { useRef, type RefObject } from 'react';
import { ChevronDown, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { ArgsArrayEditor } from '@/features/engines/ArgsArrayEditor';
import { ACCENT_SWATCHES, makeRowUid, type EngineFormDraft } from '@/features/engines/engineFormHelpers';
import { isPluginCliEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { PublicCustomEngineConfig } from '@/types/musedesk';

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
  const envValRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const savedEnvKeys = editingEngine && isPluginCliEngine(editingEngine) ? editingEngine.envKeys ?? [] : [];
  const activeEnvCount =
    (draft.clearEnv ? 0 : savedEnvKeys.filter((k) => !draft.removeEnvKeys.includes(k)).length) +
    draft.envRows.filter((r) => r.key.trim() && !savedEnvKeys.includes(r.key.trim())).length;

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
          {/* Private Env Vars (0600 local only; never returned in plaintext) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--ink-2)]">
                {pick('私有环境变量（仅存本机 0600，不回传明文值）', 'Local Environment Variables (0600 local only; values never returned)')}
              </span>
              <div className="flex items-center gap-1.5">
                {savedEnvKeys.length >= 2 && (
                  <button
                    type="button" data-testid="plugin-cli-env-clear-all"
                    onClick={() => onUpdateDraft({ clearEnv: !draft.clearEnv, removeEnvKeys: [] })}
                    className="text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
                  >
                    {draft.clearEnv ? pick('撤销清空', 'Undo clear') : pick('清空全部', 'Clear all')}
                  </button>
                )}
                <button
                  type="button" data-testid="plugin-cli-env-add-btn"
                  onClick={() => onUpdateDraft({ envRows: [...draft.envRows, { uid: makeRowUid(), key: '', value: '', showValue: false }] })}
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
                >
                  <Plus size={11} /><span>{pick('添加变量', 'Add Variable')}</span>
                </button>
              </div>
            </div>

            {editingEngine?.envVarMissing && (
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
                {pick(
                  '当前有引用的本机 $ENV_VAR 未在宿主环境中设置，请确认环境变量或在上方更新值。',
                  'A referenced $ENV_VAR is not set in the host environment. Set it on the host or update the value below.',
                )}
              </div>
            )}

            {savedEnvKeys.length > 0 && (
              <div data-testid="plugin-cli-saved-env-list" className="space-y-1.5 rounded-xl bg-[var(--surface-solid)] p-2.5 ring-1 ring-black/6 dark:ring-white/10">
                {savedEnvKeys.map((k) => {
                  const markedRemoved = draft.clearEnv || draft.removeEnvKeys.includes(k);
                  return (
                    <div key={k} data-testid={`plugin-cli-saved-env-${k}`} className={`flex flex-wrap items-center justify-between gap-2 text-xs ${markedRemoved ? 'opacity-55' : ''}`}>
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`truncate font-mono font-semibold text-[var(--ink)] ${markedRemoved ? 'line-through' : ''}`}>{k}</span>
                        <span className="text-[11px] text-[var(--ink-2)]">
                          {markedRemoved ? pick('保存时移除', 'Will remove') : pick('已保存（留空不变）', 'Saved (kept)')}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {!markedRemoved && (
                          <button
                            type="button"
                            onClick={() => {
                              const existingRow = draft.envRows.find((r) => r.key.trim() === k);
                              if (existingRow) { envValRefs.current[existingRow.uid]?.focus(); return; }
                              const uid = makeRowUid();
                              onUpdateDraft({ envRows: [...draft.envRows, { uid, key: k, value: '', showValue: false }] });
                              requestAnimationFrame(() => { envValRefs.current[uid]?.focus(); });
                            }}
                            className="text-[11px] font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                          >
                            {pick('更新值', 'Update')}
                          </button>
                        )}
                        {!draft.clearEnv && (
                          <button
                            type="button" data-testid={`plugin-cli-saved-env-remove-${k}`}
                            onClick={() => onUpdateDraft({
                              removeEnvKeys: draft.removeEnvKeys.includes(k)
                                ? draft.removeEnvKeys.filter((x) => x !== k)
                                : [...draft.removeEnvKeys, k],
                            })}
                            className="text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
                          >
                            {markedRemoved ? pick('撤销', 'Undo') : pick('移除', 'Remove')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {draft.envRows.length > 0 && (
              <div className="space-y-2">
                {draft.envRows.map((row, idx) => (
                  <div key={row.uid} className="flex flex-col gap-1.5 rounded-xl bg-[var(--surface-solid)] p-2 ring-1 ring-black/6 dark:ring-white/10 sm:flex-row sm:items-center">
                    <input
                      data-testid={`plugin-cli-env-key-${idx}`} value={row.key} spellCheck={false}
                      onChange={(e) => onUpdateDraft({ envRows: draft.envRows.map((r) => (r.uid === row.uid ? { ...r, key: e.target.value } : r)) })}
                      placeholder={pick('如 GEMINI_API_KEY', 'e.g. GEMINI_API_KEY')}
                      className="h-9 min-w-0 w-full rounded-lg bg-[var(--fill-2)] px-2.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)] sm:w-[42%]"
                    />
                    <div className="relative flex min-w-0 flex-1 items-center gap-1.5">
                      <input
                        ref={(el) => { envValRefs.current[row.uid] = el; }}
                        data-testid={`plugin-cli-env-val-${idx}`} type={row.showValue ? 'text' : 'password'}
                        autoComplete="off" spellCheck={false} value={row.value}
                        onChange={(e) => onUpdateDraft({ envRows: draft.envRows.map((r) => (r.uid === row.uid ? { ...r, value: e.target.value } : r)) })}
                        placeholder={pick('输入值或 $HOST_VAR', 'Value or $HOST_VAR')}
                        className="h-9 min-w-0 flex-1 rounded-lg bg-[var(--fill-2)] pr-9 pl-2.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                      />
                      <button
                        type="button" aria-label={row.showValue ? pick('隐藏密钥', 'Hide value') : pick('显示密钥', 'Show value')}
                        onClick={() => onUpdateDraft({ envRows: draft.envRows.map((r) => (r.uid === row.uid ? { ...r, showValue: !r.showValue } : r)) })}
                        className="absolute top-1/2 right-9 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--fill)]"
                      >
                        {row.showValue ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                      <button
                        type="button" aria-label={pick('删除环境变量', 'Remove env var')}
                        onClick={() => onUpdateDraft({ envRows: draft.envRows.filter((r) => r.uid !== row.uid) })}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[11px] text-[var(--ink-2)]">
              {pick('值支持 $HOST_VAR 格式，运行时自动读取本机宿主环境变量。', 'Values support $HOST_VAR to read from your host environment at runtime.')}
            </p>
          </div>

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
