import { Check, Copy } from 'lucide-react';
import {
  WORKSPACE_ACCENT_PALETTE,
  type WorkspaceEngineOption,
} from '@/components/WorkspaceIsolationBar';
import type { WorkspaceInfo } from '@/types/musedesk';

export function parseWorkspaceAllowedRoots(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function resolveWorkspaceCreateName(name: string, rootPath: string): string {
  const cleanName = name.trim();
  if (cleanName) return cleanName;
  const cleanRoot = rootPath.trim();
  return cleanRoot.split(/[\\/]/).filter(Boolean).pop() || '新空间';
}

export interface WorkspaceIsolationAdvancedSectionProps {
  isCreate: boolean;
  isIsolatedTenant: boolean;
  rootPath: string;
  onChangeRootPath: (value: string) => void;
  accentColor: string;
  onChangeAccentColor: (colorId: string) => void;
  allowedRootsText: string;
  onChangeAllowedRootsText: (value: string) => void;
  defaultEngine: string;
  onChangeDefaultEngine: (value: string) => void;
  engines: WorkspaceEngineOption[];
  gitAuthorName: string;
  onChangeGitAuthorName: (value: string) => void;
  gitAuthorEmail: string;
  onChangeGitAuthorEmail: (value: string) => void;
  activeWorkspace: WorkspaceInfo | null;
  realWorkspaces: WorkspaceInfo[];
  copyStyleFrom: string;
  onChangeCopyStyleFrom: (value: string) => void;
  onCopyWorkspaceStyle?: (payload: { sourceWorkspaceId: string; targetWorkspaceId: string }) => void;
}

export function WorkspaceIsolationAdvancedSection({
  isCreate, isIsolatedTenant, rootPath, onChangeRootPath, accentColor, onChangeAccentColor,
  allowedRootsText, onChangeAllowedRootsText, defaultEngine, onChangeDefaultEngine, engines,
  gitAuthorName, onChangeGitAuthorName, gitAuthorEmail, onChangeGitAuthorEmail,
  activeWorkspace, realWorkspaces, copyStyleFrom, onChangeCopyStyleFrom, onCopyWorkspaceStyle,
}: WorkspaceIsolationAdvancedSectionProps) {
  const otherWorkspaces = activeWorkspace ? realWorkspaces.filter((w) => w.id !== activeWorkspace.id) : [];

  return (
    <div data-testid="workspace-advanced-section" className="space-y-3 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/40 p-3">
      {isCreate && !isIsolatedTenant && (
        <label className="block space-y-1">
          <span className="font-semibold text-[var(--ink-2)]">自定义本地目录（选填）</span>
          <input
            type="text"
            data-testid="workspace-rootpath-input"
            value={rootPath}
            onChange={(e) => onChangeRootPath(e.target.value)}
            placeholder="留空则由电脑自动创建隔离目录，如 /Users/you/code/project"
            className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
        </label>
      )}

      <div className="space-y-1.5">
        <span className="font-semibold text-[var(--ink-2)]">顶栏醒目空间色标</span>
        <div className="flex flex-wrap items-center gap-2">
          {WORKSPACE_ACCENT_PALETTE.map((c) => {
            const selected = accentColor.toLowerCase() === c.id.toLowerCase();
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onChangeAccentColor(c.id)}
                title={c.label}
                style={{ backgroundColor: c.id }}
                className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${selected ? 'ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-[var(--surface-solid)]' : 'opacity-80 hover:opacity-100'}`}
              >
                {selected && <Check size={13} className="text-white" />}
              </button>
            );
          })}
        </div>
      </div>

      {!isIsolatedTenant && (
        <label className="block space-y-1">
          <span className="font-semibold text-[var(--ink-2)]">允许访问的额外目录白名单（每行一个）</span>
          <textarea
            data-testid="workspace-allowed-roots-input"
            rows={2}
            value={allowedRootsText}
            onChange={(e) => onChangeAllowedRootsText(e.target.value)}
            placeholder="留空则仅允许访问根目录；严禁加入其他项目目录"
            className="w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 font-mono text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
        </label>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <label className="block space-y-1">
          <span className="font-semibold text-[var(--ink-2)]">空间默认引擎</span>
          <select value={defaultEngine} onChange={(e) => onChangeDefaultEngine(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]">
            <option value="">跟随系统默认</option>
            {engines.map((eng) => <option key={eng.id} value={eng.id}>{eng.label || eng.id}</option>)}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="font-semibold text-[var(--ink-2)]">Git 作者名（防混提交）</span>
          <input type="text" value={gitAuthorName} onChange={(e) => onChangeGitAuthorName(e.target.value)} placeholder="例：Clycheng" className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]" />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="font-semibold text-[var(--ink-2)]">Git 提交邮箱（透传到本空间所有提交与命令）</span>
        <input type="email" value={gitAuthorEmail} onChange={(e) => onChangeGitAuthorEmail(e.target.value)} placeholder="例：user@users.noreply.github.com" className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]" />
      </label>

      {!isCreate && activeWorkspace && onCopyWorkspaceStyle && otherWorkspaces.length > 0 && (
        <div className="space-y-1.5 rounded-xl border border-dashed border-[var(--sep)] bg-[var(--surface-solid)]/60 p-2.5">
          <span className="inline-flex items-center gap-1 font-semibold text-[var(--ink)]"><Copy size={12} /><span>单向复制其他空间沟通风格快照（零实时联动）</span></span>
          <div className="flex items-center gap-2">
            <select value={copyStyleFrom} onChange={(e) => onChangeCopyStyleFrom(e.target.value)} className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-xs text-[var(--ink)] outline-none">
              <option value="">选择来源空间…</option>
              {otherWorkspaces.map((w) => <option key={w.id} value={w.id}>从「{w.name}」单向复制</option>)}
            </select>
            <button
              type="button"
              disabled={!copyStyleFrom}
              onClick={() => { if (!copyStyleFrom) return; onCopyWorkspaceStyle({ sourceWorkspaceId: copyStyleFrom, targetWorkspaceId: activeWorkspace.id }); onChangeCopyStyleFrom(''); }}
              className="h-8 shrink-0 rounded-lg bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)] disabled:opacity-40"
            >
              复制快照
            </button>
          </div>
        </div>
      )}

      {isCreate && realWorkspaces.length > 0 && (
        <label className="block space-y-1 rounded-xl border border-dashed border-[var(--sep)] bg-[var(--surface-solid)]/60 p-2.5">
          <span className="inline-flex items-center gap-1 font-semibold text-[var(--ink)]"><Copy size={12} /><span>单向复制沟通风格模板（一次性快照，零实时联动）</span></span>
          <select value={copyStyleFrom} onChange={(e) => onChangeCopyStyleFrom(e.target.value)} className="mt-1 h-8 w-full rounded-lg border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-xs text-[var(--ink)] outline-none">
            <option value="">不复制（完全空白隔离）</option>
            {realWorkspaces.map((w) => <option key={w.id} value={w.id}>从「{w.name}」单向复制规则快照</option>)}
          </select>
        </label>
      )}
    </div>
  );
}
