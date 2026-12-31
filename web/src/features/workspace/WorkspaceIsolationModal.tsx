import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, FolderGit2, Plus, Shield, X } from 'lucide-react';
import { resolveWorkspaceAccentColor, WORKSPACE_ACCENT_PALETTE, type WorkspaceEngineOption } from '@/components/WorkspaceIsolationBar';
import { parseWorkspaceAllowedRoots, resolveWorkspaceCreateName, WorkspaceIsolationAdvancedSection } from '@/features/workspace/WorkspaceIsolationAdvancedSection';
import type { CreateWorkspaceInput, CreateWorkspaceResult } from '@/stores/slices/types';
import type { WorkspaceInfo } from '@/types/musedesk';

export interface WorkspaceIsolationModalProps {
  open: boolean;
  mode: 'edit' | 'create';
  onModeChange: (mode: 'edit' | 'create') => void;
  onClose: () => void;
  activeWorkspace: WorkspaceInfo | null;
  realWorkspaces: WorkspaceInfo[];
  engines: WorkspaceEngineOption[];
  isIsolatedTenant?: boolean;
  onUpdateWorkspace: (payload: {
    workspaceId: string;
    name?: string;
    allowedRoots: string[];
    defaultEngine: string;
    gitAuthorName: string;
    gitAuthorEmail: string;
    accentColor: string;
  }) => void;
  onCreateWorkspace: (payload: CreateWorkspaceInput) => void | Promise<CreateWorkspaceResult>;
  onCopyWorkspaceStyle?: (payload: { sourceWorkspaceId: string; targetWorkspaceId: string }) => void;
}

export function WorkspaceIsolationModal({
  open, mode, onModeChange, onClose, activeWorkspace, realWorkspaces, engines,
  isIsolatedTenant = false, onUpdateWorkspace, onCreateWorkspace, onCopyWorkspaceStyle,
}: WorkspaceIsolationModalProps) {
  const [name, setName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [allowedRootsText, setAllowedRootsText] = useState('');
  const [defaultEngine, setDefaultEngine] = useState('');
  const [gitAuthorName, setGitAuthorName] = useState('');
  const [gitAuthorEmail, setGitAuthorEmail] = useState('');
  const [accentColor, setAccentColor] = useState<string>(WORKSPACE_ACCENT_PALETTE[0].id);
  const [copyStyleFrom, setCopyStyleFrom] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  useEffect(() => {
    if (!open) return;
    setSubmitError(null);
    setSubmitting(false);
    if (mode === 'edit' && activeWorkspace) {
      setName(activeWorkspace.name || ''); setRootPath(activeWorkspace.rootPath || '');
      setAllowedRootsText((activeWorkspace.allowedRoots || []).join('\n'));
      setDefaultEngine(activeWorkspace.defaultEngine || '');
      setGitAuthorName(activeWorkspace.gitAuthorName || ''); setGitAuthorEmail(activeWorkspace.gitAuthorEmail || '');
      setAccentColor(resolveWorkspaceAccentColor(activeWorkspace)); setCopyStyleFrom(''); setAdvancedOpen(true);
    } else {
      setName(''); setRootPath(''); setAllowedRootsText(''); setDefaultEngine('');
      setGitAuthorName(''); setGitAuthorEmail('');
      setAccentColor(WORKSPACE_ACCENT_PALETTE[realWorkspaces.length % WORKSPACE_ACCENT_PALETTE.length].id);
      setCopyStyleFrom(''); setAdvancedOpen(false);
    }
  }, [open, mode, activeWorkspace, realWorkspaces.length]);

  if (!open) return null;

  const isCreate = mode === 'create' || !activeWorkspace;
  const showAdvanced = !isCreate || advancedOpen;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const sharedFields = {
      allowedRoots: isIsolatedTenant ? [] : parseWorkspaceAllowedRoots(allowedRootsText),
      defaultEngine: defaultEngine.trim(),
      gitAuthorName: gitAuthorName.trim(),
      gitAuthorEmail: gitAuthorEmail.trim(),
      accentColor,
    };
    if (!isCreate && activeWorkspace) {
      onUpdateWorkspace({ workspaceId: activeWorkspace.id, name: name.trim() || activeWorkspace.name, ...sharedFields });
      onClose();
      return;
    }
    const cleanName = name.trim();
    const cleanRoot = isIsolatedTenant ? '' : rootPath.trim();
    if (!cleanName && !cleanRoot) { setSubmitError('请输入空间名称'); return; }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await onCreateWorkspace({
        name: resolveWorkspaceCreateName(cleanName, cleanRoot),
        ...(cleanRoot ? { rootPath: cleanRoot } : {}),
        ...sharedFields,
        ...(copyStyleFrom ? { copyStyleFromWorkspaceId: copyStyleFrom } : {}),
      });
      if (!mountedRef.current) return;
      if (res && !res.ok) { setSubmitError(res.error || '创建空间失败，请重试'); setSubmitting(false); return; }
      setSubmitting(false);
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      setSubmitError(err instanceof Error ? err.message : '创建空间失败，请重试');
      setSubmitting(false);
    }
  };

  const modalNode = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs" onClick={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="空间隔离与身份设置" data-testid="workspace-isolation-modal" className="w-full max-w-md rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield size={16} style={{ color: accentColor }} />
            <h3 className="text-sm font-bold text-[var(--ink)]">{isCreate ? '新建独立空间' : '空间隔离与身份防呆'}</h3>
          </div>
          <button type="button" disabled={submitting} onClick={onClose} className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-3)] hover:bg-[var(--fill)] hover:text-[var(--ink)] disabled:opacity-40"><X size={15} /></button>
        </div>

        <div className="mt-3 flex gap-1.5 rounded-xl bg-[var(--fill)] p-1 text-xs font-semibold">
          {activeWorkspace && (
            <button type="button" disabled={submitting} onClick={() => onModeChange('edit')} className={`flex-1 rounded-lg py-1.5 transition ${!isCreate ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>当前空间设置</button>
          )}
          <button type="button" disabled={submitting} onClick={() => onModeChange('create')} className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 transition ${isCreate ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
            <Plus size={13} /><span>新建隔离空间</span>
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-2.5">
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--ink-2)]">{isCreate ? '空间名称（填完回车即可创建）' : '空间名称'}</span>
              <input type="text" required={isCreate} autoFocus={isCreate} data-testid="quick-workspace-name-input" value={name} onChange={(e) => { setName(e.target.value); if (submitError) setSubmitError(null); }} placeholder="例：财务部 / 增长项目 / 个人副业" className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--fill-2)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]" />
              {isCreate && <p className="text-[11px] text-[var(--ink-3)]">默认自动在电脑托管目录建独立空间，无需手填本地路径。</p>}
            </label>
            {!isCreate && !isIsolatedTenant && (
              <div className="rounded-xl bg-[var(--fill-2)] px-3 py-2 text-[11px] text-[var(--ink-2)]">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]"><FolderGit2 size={12.5} /><span>绑定根目录</span></div>
                <div className="mt-0.5 truncate font-mono text-[11px]">{rootPath}</div>
              </div>
            )}
          </div>

          {isCreate && (
            <button type="button" data-testid="workspace-advanced-toggle" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((v) => !v)} className="inline-flex items-center gap-1 rounded-lg px-1 py-0.5 text-[11.5px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]">
              {advancedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>{advancedOpen ? '收起高级设置' : isIsolatedTenant ? '高级设置（选填：色标 / 默认引擎 / 风格模板）' : '高级设置（选填：自定义目录 / Git 身份 / 风格模板）'}</span>
            </button>
          )}

          {showAdvanced && WorkspaceIsolationAdvancedSection({
            isCreate, isIsolatedTenant, rootPath, onChangeRootPath: setRootPath, accentColor,
            onChangeAccentColor: setAccentColor, allowedRootsText, onChangeAllowedRootsText: setAllowedRootsText,
            defaultEngine, onChangeDefaultEngine: setDefaultEngine, engines, gitAuthorName,
            onChangeGitAuthorName: setGitAuthorName, gitAuthorEmail, onChangeGitAuthorEmail: setGitAuthorEmail,
            activeWorkspace, realWorkspaces, copyStyleFrom, onChangeCopyStyleFrom: setCopyStyleFrom, onCopyWorkspaceStyle,
          })}

          {submitError && (
            <div data-testid="workspace-create-error" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">{submitError}</div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" disabled={submitting} onClick={onClose} className="h-9 rounded-xl bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink-2)] hover:bg-[var(--fill-strong)] disabled:opacity-40">取消</button>
            <button type="submit" data-testid="workspace-isolation-submit-btn" disabled={submitting || (isCreate && !name.trim() && (isIsolatedTenant || !rootPath.trim()))} className="h-9 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:brightness-105 disabled:opacity-50">
              {submitting ? '创建中…' : isCreate ? '创建独立空间' : '保存隔离设置'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
