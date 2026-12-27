import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  FolderGit2,
  GitCommitHorizontal,
  Plus,
  Shield,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { WorkspaceInfo } from '@/types/musedesk';

export const WORKSPACE_ACCENT_PALETTE = [
  { id: '#0071E3', label: '空间蓝' },
  { id: '#16A34A', label: '项目绿' },
  { id: '#D97706', label: '警戒琥珀' },
  { id: '#DC2626', label: '隔离红' },
  { id: '#7C3AED', label: '研发紫' },
  { id: '#0891B2', label: '青蓝' },
] as const;

export function resolveWorkspaceAccentColor(ws?: WorkspaceInfo | null): string {
  if (!ws) return '#64748B';
  if (ws.accentColor && /^#[0-9a-fA-F]{6}$/.test(ws.accentColor.trim())) {
    return ws.accentColor.trim();
  }
  let hash = 0;
  const seed = ws.id || ws.name || 'general';
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return WORKSPACE_ACCENT_PALETTE[hash % WORKSPACE_ACCENT_PALETTE.length].id;
}

export function resolveEffectiveWorkspace(
  activeThread: { workspaceId?: string; workspace?: string } | null | undefined,
  selectedWorkspaceId: string,
  workspaces: WorkspaceInfo[],
): WorkspaceInfo | null {
  const real = workspaces.filter((w) => w.id !== 'ws_shared');
  if (selectedWorkspaceId && selectedWorkspaceId !== 'all') {
    const selected = real.find((w) => w.id === selectedWorkspaceId);
    if (selected) return selected;
  }
  if (!activeThread) return null;
  if (
    activeThread.workspaceId &&
    activeThread.workspaceId !== 'ws_shared' &&
    activeThread.workspaceId !== '__general__'
  ) {
    const byId = real.find((w) => w.id === activeThread.workspaceId);
    if (byId) return byId;
  }
  const wsPath = (activeThread.workspace || '').trim().replace(/[\\/]+$/, '');
  if (wsPath) {
    let best: WorkspaceInfo | null = null;
    for (const w of real) {
      const root = (w.rootPath || '').trim().replace(/[\\/]+$/, '');
      if (!root) continue;
      if (wsPath === root || wsPath.startsWith(`${root}/`) || wsPath.startsWith(`${root}\\`)) {
        if (!best || root.length > (best.rootPath || '').length) {
          best = w;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

export interface WorkspaceEngineOption {
  id: string;
  label: string;
}

export interface WorkspaceIsolationBarProps {
  activeWorkspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
  engines: WorkspaceEngineOption[];
  onUpdateWorkspace: (payload: {
    workspaceId: string;
    name?: string;
    allowedRoots: string[];
    defaultEngine: string;
    gitAuthorName: string;
    gitAuthorEmail: string;
    accentColor: string;
  }) => void;
  onCreateWorkspace: (payload: {
    name: string;
    rootPath: string;
    allowedRoots: string[];
    defaultEngine: string;
    gitAuthorName: string;
    gitAuthorEmail: string;
    accentColor: string;
    copyStyleFromWorkspaceId?: string;
  }) => void;
  onCopyWorkspaceStyle?: (payload: {
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
  }) => void;
}

export function WorkspaceIsolationBar({
  activeWorkspace,
  workspaces,
  engines,
  onUpdateWorkspace,
  onCreateWorkspace,
  onCopyWorkspaceStyle,
}: WorkspaceIsolationBarProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'edit' | 'create'>('edit');

  const realWorkspaces = useMemo(
    () => workspaces.filter((w) => w.id !== 'ws_shared'),
    [workspaces],
  );
  const accent = resolveWorkspaceAccentColor(activeWorkspace);
  const label = activeWorkspace?.name || '通用空间';

  const [name, setName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [allowedRootsText, setAllowedRootsText] = useState('');
  const [defaultEngine, setDefaultEngine] = useState('');
  const [gitAuthorName, setGitAuthorName] = useState('');
  const [gitAuthorEmail, setGitAuthorEmail] = useState('');
  const [accentColor, setAccentColor] = useState<string>(WORKSPACE_ACCENT_PALETTE[0].id);
  const [copyStyleFrom, setCopyStyleFrom] = useState('');

  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && activeWorkspace) {
      setName(activeWorkspace.name || '');
      setRootPath(activeWorkspace.rootPath || '');
      setAllowedRootsText((activeWorkspace.allowedRoots || []).join('\n'));
      setDefaultEngine(activeWorkspace.defaultEngine || '');
      setGitAuthorName(activeWorkspace.gitAuthorName || '');
      setGitAuthorEmail(activeWorkspace.gitAuthorEmail || '');
      setAccentColor(resolveWorkspaceAccentColor(activeWorkspace));
      setCopyStyleFrom('');
    } else {
      setMode('create');
      setName('');
      setRootPath('');
      setAllowedRootsText('');
      setDefaultEngine('');
      setGitAuthorName('');
      setGitAuthorEmail('');
      setAccentColor(WORKSPACE_ACCENT_PALETTE[realWorkspaces.length % WORKSPACE_ACCENT_PALETTE.length].id);
      setCopyStyleFrom('');
    }
  }, [open, mode, activeWorkspace, realWorkspaces.length]);

  const parseRoots = (raw: string) =>
    raw
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'edit' && activeWorkspace) {
      onUpdateWorkspace({
        workspaceId: activeWorkspace.id,
        name: name.trim() || activeWorkspace.name,
        allowedRoots: parseRoots(allowedRootsText),
        defaultEngine: defaultEngine.trim(),
        gitAuthorName: gitAuthorName.trim(),
        gitAuthorEmail: gitAuthorEmail.trim(),
        accentColor,
      });
      setOpen(false);
      return;
    }
    if (!rootPath.trim()) return;
    onCreateWorkspace({
      name: name.trim() || rootPath.trim().split('/').filter(Boolean).pop() || '新空间',
      rootPath: rootPath.trim(),
      allowedRoots: parseRoots(allowedRootsText),
      defaultEngine: defaultEngine.trim(),
      gitAuthorName: gitAuthorName.trim(),
      gitAuthorEmail: gitAuthorEmail.trim(),
      accentColor,
      ...(copyStyleFrom ? { copyStyleFromWorkspaceId: copyStyleFrom } : {}),
    });
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        data-testid="topbar-workspace-badge"
        onClick={() => {
          setMode(activeWorkspace ? 'edit' : 'create');
          setOpen(true);
        }}
        title={
          activeWorkspace?.gitAuthorEmail
            ? `当前隔离空间：${label}（Git 身份：${activeWorkspace.gitAuthorEmail}）· 点击配置空间隔离`
            : `当前隔离空间：${label} · 点击配置空间色标、目录白名单与 Git 身份`
        }
        className="inline-flex h-8 max-w-[190px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs font-semibold text-[var(--ink)] shadow-2xs transition hover:bg-[var(--fill)]"
      >
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-black/10 dark:ring-white/15"
          style={{ backgroundColor: accent }}
          aria-hidden="true"
        />
        <span className="truncate">{label}</span>
        {activeWorkspace?.gitAuthorEmail && (
          <GitCommitHorizontal size={12} className="shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
        )}
        <SlidersHorizontal size={11.5} className="shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="空间隔离与身份设置"
              data-testid="workspace-isolation-modal"
              className="w-full max-w-md rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shield size={16} style={{ color: accentColor }} />
                  <h3 className="text-sm font-bold text-[var(--ink)]">空间隔离与身份防呆</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-3)] hover:bg-[var(--fill)] hover:text-[var(--ink)]"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="mt-3 flex gap-1.5 rounded-xl bg-[var(--fill)] p-1 text-xs font-semibold">
                {activeWorkspace && (
                  <button
                    type="button"
                    onClick={() => setMode('edit')}
                    className={`flex-1 rounded-lg py-1.5 transition ${
                      mode === 'edit'
                        ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs'
                        : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    当前空间设置
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMode('create')}
                  className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                    mode === 'create'
                      ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs'
                      : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  <Plus size={13} />
                  <span>新建隔离空间</span>
                </button>
              </div>

              <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 gap-2.5">
                  <label className="block space-y-1">
                    <span className="font-semibold text-[var(--ink-2)]">空间名称</span>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例：公司项目 / 个人副业"
                      className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>

                  {mode === 'create' ? (
                    <label className="block space-y-1">
                      <span className="font-semibold text-[var(--ink-2)]">空间根目录（必填，物理隔离）</span>
                      <input
                        type="text"
                        required
                        value={rootPath}
                        onChange={(e) => setRootPath(e.target.value)}
                        placeholder="/Users/you/code/my-project"
                        className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                  ) : (
                    <div className="rounded-xl bg-[var(--fill-2)] px-3 py-2 text-[11px] text-[var(--ink-2)]">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                        <FolderGit2 size={12.5} />
                        <span>绑定根目录</span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px]">{rootPath}</div>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <span className="font-semibold text-[var(--ink-2)]">顶栏醒目空间色标</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {WORKSPACE_ACCENT_PALETTE.map((c) => {
                      const selected = accentColor.toLowerCase() === c.id.toLowerCase();
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setAccentColor(c.id)}
                          title={c.label}
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${
                            selected ? 'ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-[var(--surface-solid)]' : 'opacity-80 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: c.id }}
                        >
                          {selected && <Check size={13} className="text-white" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="font-semibold text-[var(--ink-2)]">允许访问的额外目录白名单（每行一个）</span>
                  <textarea
                    rows={2}
                    value={allowedRootsText}
                    onChange={(e) => setAllowedRootsText(e.target.value)}
                    placeholder="留空则仅允许访问根目录；严禁加入其他项目目录"
                    className="w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 py-2 font-mono text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block space-y-1">
                    <span className="font-semibold text-[var(--ink-2)]">空间默认引擎</span>
                    <select
                      value={defaultEngine}
                      onChange={(e) => setDefaultEngine(e.target.value)}
                      className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    >
                      <option value="">跟随系统默认</option>
                      {engines.map((eng) => (
                        <option key={eng.id} value={eng.id}>
                          {eng.label || eng.id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-[var(--ink-2)]">Git 作者名（防混提交）</span>
                    <input
                      type="text"
                      value={gitAuthorName}
                      onChange={(e) => setGitAuthorName(e.target.value)}
                      placeholder="例：Clycheng"
                      className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="font-semibold text-[var(--ink-2)]">Git 提交邮箱（透传到本空间所有提交与命令）</span>
                  <input
                    type="email"
                    value={gitAuthorEmail}
                    onChange={(e) => setGitAuthorEmail(e.target.value)}
                    placeholder="例：user@users.noreply.github.com"
                    className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                {mode === 'edit' && activeWorkspace && onCopyWorkspaceStyle && realWorkspaces.filter((w) => w.id !== activeWorkspace.id).length > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-2.5">
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--ink)]">
                      <Copy size={12} />
                      <span>单向复制其他空间沟通风格快照（零实时联动）</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <select
                        value={copyStyleFrom}
                        onChange={(e) => setCopyStyleFrom(e.target.value)}
                        className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-xs text-[var(--ink)] outline-none"
                      >
                        <option value="">选择来源空间…</option>
                        {realWorkspaces
                          .filter((w) => w.id !== activeWorkspace.id)
                          .map((w) => (
                            <option key={w.id} value={w.id}>
                              从「{w.name}」单向复制
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={!copyStyleFrom}
                        onClick={() => {
                          if (!copyStyleFrom) return;
                          onCopyWorkspaceStyle({
                            sourceWorkspaceId: copyStyleFrom,
                            targetWorkspaceId: activeWorkspace.id,
                          });
                          setCopyStyleFrom('');
                        }}
                        className="h-8 shrink-0 rounded-lg bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)] disabled:opacity-40"
                      >
                        复制快照
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'create' && realWorkspaces.length > 0 && (
                  <label className="block space-y-1 rounded-xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-2.5">
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--ink)]">
                      <Copy size={12} />
                      <span>单向复制沟通风格模板（仅一次性快照，零实时联动）</span>
                    </span>
                    <select
                      value={copyStyleFrom}
                      onChange={(e) => setCopyStyleFrom(e.target.value)}
                      className="mt-1 h-8 w-full rounded-lg border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-xs text-[var(--ink)] outline-none"
                    >
                      <option value="">不复制（完全空白隔离）</option>
                      {realWorkspaces.map((w) => (
                        <option key={w.id} value={w.id}>
                          从「{w.name}」单向复制规则快照
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="h-9 rounded-xl bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="h-9 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:brightness-105"
                  >
                    {mode === 'edit' ? '保存隔离设置' : '创建独立空间'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
