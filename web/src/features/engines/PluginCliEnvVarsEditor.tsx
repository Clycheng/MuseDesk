import { useRef } from 'react';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { makeRowUid, type EngineFormDraft } from '@/features/engines/engineFormHelpers';
import { useT } from '@/lib/i18n';
import {
  isSavedEnvKeyMarkedRemoved, removePluginCliEnvRow, toggleSavedEnvKeyRemoval,
  updatePluginCliEnvRow, upsertPluginCliEnvRowForKey,
} from './pluginCliEnvHelpers';

export interface PluginCliEnvVarsEditorProps {
  draft: EngineFormDraft;
  savedEnvKeys: string[];
  envVarMissing?: boolean;
  onUpdateDraft: (patch: Partial<EngineFormDraft>) => void;
}

export function PluginCliEnvVarsEditor({
  draft, savedEnvKeys, envVarMissing, onUpdateDraft,
}: PluginCliEnvVarsEditorProps) {
  const { pick } = useT();
  const envValRefs = useRef<Record<string, HTMLInputElement | null>>({});

  return (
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

      {envVarMissing && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
          {pick('当前有引用的本机 $ENV_VAR 未在宿主环境中设置，请确认环境变量或在上方更新值。', 'A referenced $ENV_VAR is not set in the host environment. Set it on the host or update the value below.')}
        </div>
      )}

      {savedEnvKeys.length > 0 && (
        <div data-testid="plugin-cli-saved-env-list" className="space-y-1.5 rounded-xl bg-[var(--surface-solid)] p-2.5 ring-1 ring-black/6 dark:ring-white/10">
          {savedEnvKeys.map((k) => {
            const markedRemoved = isSavedEnvKeyMarkedRemoved(k, draft);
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
                        const res = upsertPluginCliEnvRowForKey(draft.envRows, k);
                        if (!res.created) { envValRefs.current[res.focusUid]?.focus(); return; }
                        onUpdateDraft({ envRows: res.rows });
                        requestAnimationFrame(() => { envValRefs.current[res.focusUid]?.focus(); });
                      }}
                      className="text-[11px] font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                    >
                      {pick('更新值', 'Update')}
                    </button>
                  )}
                  {!draft.clearEnv && (
                    <button
                      type="button" data-testid={`plugin-cli-saved-env-remove-${k}`}
                      onClick={() => onUpdateDraft({ removeEnvKeys: toggleSavedEnvKeyRemoval(draft.removeEnvKeys, k) })}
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
                onChange={(e) => onUpdateDraft({ envRows: updatePluginCliEnvRow(draft.envRows, row.uid, { key: e.target.value }) })}
                placeholder={pick('如 GEMINI_API_KEY', 'e.g. GEMINI_API_KEY')}
                className="h-9 min-w-0 w-full rounded-lg bg-[var(--fill-2)] px-2.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)] sm:w-[42%]"
              />
              <div className="relative flex min-w-0 flex-1 items-center gap-1.5">
                <input
                  ref={(el) => { envValRefs.current[row.uid] = el; }}
                  data-testid={`plugin-cli-env-val-${idx}`} type={row.showValue ? 'text' : 'password'}
                  autoComplete="off" spellCheck={false} value={row.value}
                  onChange={(e) => onUpdateDraft({ envRows: updatePluginCliEnvRow(draft.envRows, row.uid, { value: e.target.value }) })}
                  placeholder={pick('输入值或 $HOST_VAR', 'Value or $HOST_VAR')}
                  className="h-9 min-w-0 flex-1 rounded-lg bg-[var(--fill-2)] pr-9 pl-2.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                />
                <button
                  type="button" aria-label={row.showValue ? pick('隐藏密钥', 'Hide value') : pick('显示密钥', 'Show value')}
                  onClick={() => onUpdateDraft({ envRows: updatePluginCliEnvRow(draft.envRows, row.uid, { showValue: !row.showValue }) })}
                  className="absolute top-1/2 right-9 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--fill)]"
                >
                  {row.showValue ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
                <button
                  type="button" aria-label={pick('删除环境变量', 'Remove env var')}
                  onClick={() => onUpdateDraft({ envRows: removePluginCliEnvRow(draft.envRows, row.uid) })}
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
  );
}
