import { Activity, FileCheck2, FileQuestion } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type ConstitutionPathErrorReason,
  DEFAULT_AUTOPILOT_CONSTITUTION_PATH,
  validateAutopilotConstitutionPath,
} from '@/features/group/drawers/groupAutopilotHelpers';
import { useT } from '@/lib/i18n';
import type { ThreadAutopilotState } from '@/types/musedesk';

export interface GroupAutopilotConstitutionPanelProps {
  autopilot: ThreadAutopilotState;
  initialized?: boolean;
  hostOffline: boolean;
  onSaveConstitutionPath: (constitutionPath: string) => void;
}

function formatPathError(reason: ConstitutionPathErrorReason, pick: (zh: string, en: string) => string): string {
  switch (reason) {
    case 'too_long':
      return pick('路径不能超过 160 个字符', 'Path cannot exceed 160 characters');
    case 'illegal_scheme':
      return pick('不允许使用 file:// 或空字节', 'file:// schemes and NUL bytes are not allowed');
    case 'absolute_path':
      return pick('仅允许工作区内相对路径（禁用 / 或盘符）', 'Workspace-relative path only (no leading / or drive letter)');
    case 'trailing_slash':
      return pick('请指向具体 Markdown 文件而非目录', 'Must point to a file, not a directory');
    case 'sensitive_path':
      return pick('禁止指向密钥、环境文件或敏感目录（如 .env / .git / .ssh）', 'Sensitive files or directories (.env, .git, .ssh, keys) are not allowed');
    default:
      return pick('禁止包含 ..、非法冒号或保留设备名', 'Disallowed .. traversal, colon, or reserved device segment');
  }
}

export function GroupAutopilotConstitutionPanel({
  autopilot,
  initialized = true,
  hostOffline,
  onSaveConstitutionPath,
}: GroupAutopilotConstitutionPanelProps) {
  const { pick } = useT();
  const savedPath = autopilot.config.constitutionPath || DEFAULT_AUTOPILOT_CONSTITUTION_PATH;
  const [draftPath, setDraftPath] = useState(savedPath);

  useEffect(() => {
    setDraftPath(savedPath);
  }, [savedPath]);

  const check = validateAutopilotConstitutionPath(draftPath);
  const canSave = !hostOffline && check.ok && check.value !== savedPath;
  const found = autopilot.constitutionFound;
  const signalCount = autopilot.lastSignalCount;

  return (
    <div data-testid="group-autopilot-constitution-panel" className="space-y-2 border-t border-[var(--border)] pt-2.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[11px] font-semibold text-[var(--ink-2)]">
          {pick('群产品宪法（只读挂载）', 'Group Constitution (Read-only)')}
        </span>
        <span
          data-testid="group-autopilot-constitution-status"
          className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
            found === true
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-[var(--fill)] text-[var(--ink-2)]'
          }`}
        >
          {found === true ? <FileCheck2 size={11} className="shrink-0" /> : <FileQuestion size={11} className="shrink-0" />}
          <span className="truncate">
            {found === true
              ? pick(`已挂载 ${savedPath}`, `Mounted ${savedPath}`)
              : found === false
                ? pick(`未发现 ${savedPath}`, `Not found: ${savedPath}`)
                : initialized
                  ? pick('旧版节点未上报', 'Not reported by legacy node')
                  : pick('保存或开启后探测', 'Probed after save/enable')}
          </span>
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <input
          type="text"
          data-testid="group-autopilot-constitution-input"
          value={draftPath}
          disabled={hostOffline}
          placeholder={DEFAULT_AUTOPILOT_CONSTITUTION_PATH}
          aria-label={pick('宪法相对路径', 'Constitution relative path')}
          onChange={(e) => setDraftPath(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-lg bg-[var(--surface-solid)] px-2.5 font-mono text-xs text-[var(--ink)] ring-1 ring-black/8 outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:opacity-50 dark:ring-white/12"
        />
        <button
          type="button"
          data-testid="group-autopilot-constitution-save"
          disabled={!canSave}
          onClick={() => check.ok && onSaveConstitutionPath(check.value)}
          className="h-8 shrink-0 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {pick('保存', 'Save')}
        </button>
      </div>

      {!check.ok && (
        <div data-testid="group-autopilot-constitution-error" role="alert" className="text-[11px] font-medium text-red-600 dark:text-red-400">
          {formatPathError(check.reason, pick)}
        </div>
      )}

      <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
        <Activity size={12} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <span data-testid="group-autopilot-signal-count">
          {typeof signalCount === 'number'
            ? pick(`启动前巡检信号：${signalCount} 条`, `Pre-wave patrol signals: ${signalCount}`)
            : pick('启动前巡检信号：未运行', 'Pre-wave patrol signals: idle')}
        </span>
      </div>
    </div>
  );
}
