import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  ChevronRight,
  Eraser,
  FolderOpen,
  Forward,
  Info,
  Lock,
  Pencil,
  Plus,
  Search,
  Share2,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  APPLE_SPRING,
  getEngineInfo,
  getHostEngineList,
  getRolePreset,
  isBuiltinEngine,
  isEngineReady,
  isPluginCliEngine,
  isProfileEmpty,
  normalizeAgentProfile,
  profilesEqual,
  ROLE_PRESETS,
  toUIEngineKey,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, EnginePill, GroupAvatar } from '@/components/Avatar';
import { AgentProfileCard } from '@/components/AgentProfileCard';
import { AgentProfileEditor } from '@/components/AgentProfileEditor';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { Agent, AgentProfile, DiffState, EngineKey, Host, Skill, Thread, WorkspaceInfo } from '@/types/musedesk';

function DrawerShell({
  open,
  onClose,
  title,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[70] bg-black/25 backdrop-blur-md"
        >
          <motion.div
            initial={{ x: '105%' }}
            animate={{ x: 0 }}
            exit={{ x: '105%' }}
            transition={APPLE_SPRING}
            className="absolute top-3 right-3 bottom-3 flex w-[min(410px,calc(100%-24px))] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.3)] ring-1 ring-black/5 dark:ring-white/10"
          >
            <div className="flex items-center justify-between px-5 pt-4.5 pb-2">
              <span className="text-[17px] font-semibold tracking-tight">{title}</span>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                aria-label="关闭"
              >
                <X size={15} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-5">{children}</div>
            {footer && <div className="flex justify-end gap-2.5 border-t border-[var(--sep)] px-5 py-3.5">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function SettingsDrawer({
  open,
  onClose,
  host,
  thread,
  agents,
  threads,
  workspaces = [],
  skills = [],
  initialEditProfile = false,
  uiMode = 'geek',
  canDirectSendExample = true,
  exampleDisabledReason = null,
  onRunExamplePrompt,
  onSwitchEngine,
  onSetPermission,
  onSetWorkspace,
  onUpdateProfile,
  onSetPlatformAdmin,
  onClearThread,
  onDeleteAgent,
  onDeleteGroup,
  onGotoThread,
  onUpdateGroup,
  onSetGroupRelayLimit,
  onShareEmployee,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  thread: Thread | null;
  agents: Agent[];
  threads: Thread[];
  workspaces?: WorkspaceInfo[];
  skills?: Skill[];
  initialEditProfile?: boolean;
  uiMode?: UIMode;
  canDirectSendExample?: boolean;
  exampleDisabledReason?: 'offline' | 'busy' | null;
  onRunExamplePrompt?: (prompt: string, mode: 'send' | 'fill') => void;
  onSwitchEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
  onSetPermission?: (agentId: string, mode: 'auto' | 'ask' | 'readonly') => void;
  onSetWorkspace?: (agentId: string, workspacePath: string) => void;
  onUpdateProfile?: (
    agentId: string,
    name: string,
    role: string,
    profile?: AgentProfile | null,
    includeProfile?: boolean,
    trustedRelayTargets?: string[],
    includeTrustedRelayTargets?: boolean,
  ) => void;
  onSetPlatformAdmin?: (agentId: string, enabled: boolean) => void;
  onClearThread?: (threadId: string) => void;
  onDeleteAgent?: (agentId: string) => void;
  onDeleteGroup?: (threadId: string) => void;
  onGotoThread: (threadId: string) => void;
  onUpdateGroup: (threadId: string, action: 'add' | 'remove' | 'setLead' | 'rename', agentRawId: string) => void;
  onSetGroupRelayLimit?: (threadId: string, maxTurns: 8 | 15) => void;
  onShareEmployee?: (agent: Agent) => void;
}) {
  const isDm = thread?.type === 'dm';
  const isSimple = uiMode === 'simple';
  const { pick, locale } = useT();
  const langKey = locale === 'zh-CN' ? 'zh' : 'en';
  const dmAgent = isDm && thread ? agents.find((a) => a.id === thread.agentId) : undefined;
  const cloneDraftProfile = (p?: AgentProfile): AgentProfile => ({
    ...(p?.presetId ? { presetId: p.presetId } : {}),
    ...(typeof p?.grad === 'number' ? { grad: p.grad } : {}),
    summary: p?.summary ?? '',
    instructions: p?.instructions ?? '',
    strengths: [...(p?.strengths ?? [])],
    examplePrompts: [...(p?.examplePrompts ?? [])],
    boundSkills: [...(p?.boundSkills ?? [])],
    skillRefs: p?.skillRefs ? p.skillRefs.map((r) => ({ ...r })) : [],
  });

  const [wsInput, setWsInput] = useState(dmAgent?.workspace || '');
  const [nameInput, setNameInput] = useState(dmAgent?.name || '');
  const [roleInput, setRoleInput] = useState(dmAgent?.role || '');
  const [engineInput, setEngineInput] = useState<EngineKey>(dmAgent?.engine || 'Antigravity');
  const [permInput, setPermInput] = useState<'auto' | 'ask' | 'readonly'>(dmAgent?.permissionMode ?? 'auto');
  const [profileDraft, setProfileDraft] = useState<AgentProfile>(() => cloneDraftProfile(dmAgent?.profile));
  const [trustedDraft, setTrustedDraft] = useState<string[]>(() => [...(dmAgent?.trustedRelayTargets ?? [])]);
  const [partnerSearch, setPartnerSearch] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [groupNameInput, setGroupNameInput] = useState(thread?.name || '');
  const [editingGroupName, setEditingGroupName] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmPlatformAdmin, setConfirmPlatformAdmin] = useState(false);
  const profileEditorAnchorRef = useRef<HTMLDivElement>(null);
  const trustedPartnersAnchorRef = useRef<HTMLDivElement>(null);
  const initSessionKeyRef = useRef<string | null>(null);

  const syncDraftFromAgent = (agent: Agent) => {
    setWsInput(agent.workspace);
    setNameInput(agent.name);
    setRoleInput(agent.role);
    setEngineInput(agent.engine);
    setPermInput(agent.permissionMode ?? 'auto');
    setProfileDraft(cloneDraftProfile(agent.profile));
    setTrustedDraft([...(agent.trustedRelayTargets ?? [])]);
    setPartnerSearch('');
  };

  useEffect(() => {
    if (!open) {
      initSessionKeyRef.current = null;
      return;
    }
    const sessionKey = `${thread?.id ?? ''}:${dmAgent?.id ?? ''}`;
    if (initSessionKeyRef.current === sessionKey) {
      return;
    }
    initSessionKeyRef.current = sessionKey;
    setConfirmClear(false);
    setConfirmDelete(false);
    setConfirmPlatformAdmin(false);
    if (dmAgent) {
      syncDraftFromAgent(dmAgent);
      const startEditing = Boolean(initialEditProfile);
      setEditingProfile(startEditing);
      if (startEditing) {
        const timer = window.setTimeout(() => {
          profileEditorAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
        return () => window.clearTimeout(timer);
      }
    } else if (thread && !isDm) {
      setGroupNameInput(thread.name);
      setEditingGroupName(false);
    }
    // Initialize only when opening the drawer or switching target thread/agent,
    // so background host.sync/status updates never wipe unsaved drafts or snap back into edit mode after saving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, thread?.id, dmAgent?.id, isDm, initialEditProfile]);

  useEffect(() => {
    if (!confirmPlatformAdmin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setConfirmPlatformAdmin(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [confirmPlatformAdmin]);

  if (!thread || !host) return null;

  const hostAgents = agents.filter((a) => a.hostId === host.id);
  const hostPartnerCandidates = threads.filter((t) => t.hostId === host.id && t.id !== thread.id);
  const candidateThreadMap = new Map(hostPartnerCandidates.map((t) => [t.id, t]));
  const normalizedSavedTrusted = Array.from(
    new Set((dmAgent?.trustedRelayTargets ?? []).filter((tid) => candidateThreadMap.has(tid))),
  ).sort();
  const normalizedDraftTrusted = Array.from(
    new Set(trustedDraft.filter((tid) => candidateThreadMap.has(tid))),
  ).sort();
  const hasStaleSavedTrusted = Boolean(
    dmAgent && (dmAgent.trustedRelayTargets ?? []).some((tid) => !candidateThreadMap.has(tid)),
  );
  const trustedChanged = Boolean(
    dmAgent &&
      (normalizedSavedTrusted.length !== normalizedDraftTrusted.length ||
        normalizedSavedTrusted.some((tid, idx) => tid !== normalizedDraftTrusted[idx])),
  );
  const activeTrustedThreads = normalizedSavedTrusted
    .map((tid) => candidateThreadMap.get(tid))
    .filter((t): t is Thread => Boolean(t));
  const realWorkspaces = workspaces.filter(
    (w) => w.id !== 'ws_shared' && w.rootPath && w.name !== 'Codex 任务区' && w.name !== 'Claude 临时工作区',
  );
  const isGeneralWs = (p: string) => p === '__general__' || p.includes('/.musedesk/general');
  const currentPerm = dmAgent?.permissionMode ?? 'auto';
  const profileChanged = Boolean(dmAgent && !profilesEqual(profileDraft, dmAgent.profile));
  const hasProfileChanges = Boolean(
    dmAgent &&
      (nameInput.trim() !== dmAgent.name ||
        roleInput.trim() !== dmAgent.role ||
        profileChanged ||
        trustedChanged ||
        (!isSimple &&
          (engineInput !== dmAgent.engine ||
            permInput !== currentPerm ||
            (wsInput.trim() !== '' &&
              wsInput.trim() !== dmAgent.workspace &&
              !(wsInput.trim() === '__general__' && isGeneralWs(dmAgent.workspace)))))),
  );

  const resetProfileDraft = () => {
    if (!dmAgent) return;
    syncDraftFromAgent(dmAgent);
    setEditingProfile(false);
  };

  const enterProfileEdit = (scrollTarget: false | 'profile' | 'partners' = false) => {
    if (dmAgent) {
      syncDraftFromAgent(dmAgent);
    }
    setEditingProfile(true);
    if (scrollTarget === 'profile') {
      window.setTimeout(() => {
        profileEditorAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } else if (scrollTarget === 'partners') {
      window.setTimeout(() => {
        trustedPartnersAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  };

  const handleSaveProfile = () => {
    if (!dmAgent || !nameInput.trim() || !hasProfileChanges) return;
    const shouldPersistTrusted = trustedChanged || hasStaleSavedTrusted;
    if (nameInput.trim() !== dmAgent.name || roleInput.trim() !== dmAgent.role || profileChanged || trustedChanged) {
      onUpdateProfile?.(
        dmAgent.id,
        nameInput.trim(),
        roleInput.trim() || dmAgent.role,
        profileChanged ? (normalizeAgentProfile(profileDraft) ?? null) : undefined,
        profileChanged,
        shouldPersistTrusted ? normalizedDraftTrusted : undefined,
        shouldPersistTrusted,
      );
    }
    if (!isSimple) {
      if (engineInput !== dmAgent.engine) {
        onSwitchEngine(thread.id, dmAgent.id, engineInput);
      }
      if (onSetPermission && permInput !== currentPerm) {
        onSetPermission(dmAgent.id, permInput);
      }
      const nextWs = wsInput.trim() || '__general__';
      if (
        onSetWorkspace &&
        nextWs !== dmAgent.workspace &&
        !(nextWs === '__general__' && isGeneralWs(dmAgent.workspace))
      ) {
        onSetWorkspace(dmAgent.id, nextWs);
      }
    }
    setEditingProfile(false);
  };

  const matchedRolePreset = getRolePreset(roleInput);
  const canFillRoleTemplate =
    isProfileEmpty(profileDraft) && Boolean(matchedRolePreset && matchedRolePreset.key !== 'custom');

  const editFooter =
    isDm && dmAgent && editingProfile ? (
      <>
        <button
          type="button"
          onClick={resetProfileDraft}
          className="h-9.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={!nameInput.trim() || !hasProfileChanges}
          onClick={handleSaveProfile}
          className="inline-flex h-9.5 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4.5 text-xs font-semibold text-white transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40"
        >
          <Check size={13} strokeWidth={2.8} />
          {pick('保存修改', 'Save Changes')}
        </button>
      </>
    ) : undefined;

  return (
    <DrawerShell
      open={open}
      onClose={onClose}
      title={
        isDm
          ? isSimple
            ? pick('员工简历', 'Employee Profile')
            : pick('Agent 详情', 'Agent Details')
          : pick('群聊详情', 'Group Details')
      }
      footer={editFooter}
    >
      {isDm && dmAgent ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center py-2 text-center">
            <AgentAvatar name={(editingProfile ? nameInput.trim() : '') || dmAgent.name} grad={dmAgent.grad} size={74} />
            {!editingProfile ? (
              <>
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="text-xl font-bold">{dmAgent.name}</span>
                  {isSimple && <AIBadge />}
                  {dmAgent.isPlatformAdmin && (
                    <span
                      data-testid="drawer-platform-admin-badge"
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#eef2ff] px-2 py-0.5 text-[11px] font-semibold text-[#3730a3] ring-1 ring-indigo-500/20 dark:bg-indigo-500/20 dark:text-[#c7d2fe] dark:ring-indigo-400/25"
                    >
                      <ShieldCheck size={11} className="shrink-0" aria-hidden="true" />
                      <span>
                        {isSimple
                          ? pick('平台总管', 'Manager')
                          : pick('平台秘书 · Admin', 'Secretary · Admin')}
                      </span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => enterProfileEdit(false)}
                    title={isSimple ? pick('编辑员工简历', 'Edit employee profile') : pick('编辑 Agent 信息', 'Edit Agent settings')}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                  >
                    <Pencil size={13} />
                  </button>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--ink-2)]">
                  <span>{dmAgent.role}</span>
                  {!isSimple && (() => {
                    const dmEngInfo = getEngineInfo(host, dmAgent.engine);
                    return (
                      <>
                        <span>·</span>
                        {isPluginCliEngine(dmEngInfo) && dmEngInfo?.command && (
                          <span className="max-w-[140px] truncate font-mono text-[11px] text-[var(--ink-2)]">
                            {dmEngInfo.command}
                          </span>
                        )}
                        <EnginePill engine={dmAgent.engine} info={dmEngInfo} />
                      </>
                    );
                  })()}
                </div>
              </>
            ) : (
              <div className="mt-3 w-full space-y-3 rounded-2xl bg-[var(--fill-2)] p-3.5 text-left">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('名称', 'Name')}</label>
                  <input
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder={pick('例如：MuseDesk 负责人', 'e.g. MuseDesk Lead')}
                    className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 text-sm font-medium outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('角色 / 职责', 'Role')}</label>
                  <input
                    value={roleInput}
                    onChange={(e) => setRoleInput(e.target.value)}
                    placeholder={pick('例如：全栈开发 / 产品经理', 'e.g. Full-Stack Engineer')}
                    className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {ROLE_PRESETS.filter((r) => r.key !== 'custom').map((r) => {
                      const lbl = langKey === 'en' ? r.labelEn : r.labelZh;
                      const activeChip = roleInput === r.labelZh || roleInput === r.labelEn;
                      return (
                        <button
                          key={r.key}
                          type="button"
                          onClick={() => setRoleInput(lbl)}
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                            activeChip
                              ? 'bg-[var(--accent)] text-white'
                              : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {!isSimple && (
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('AI 引擎', 'AI Engine')}</label>
                    {(() => {
                      const allEngines = getHostEngineList(host);
                      const useTwoCol = allEngines.length >= 4;
                      return (
                        <div className={`grid ${useTwoCol ? 'grid-cols-2' : 'grid-cols-3'} gap-1 rounded-xl bg-[var(--surface-solid)] p-1`}>
                          {allEngines.map((info) => {
                            const uiKey = toUIEngineKey(info.engine);
                            const ready = isEngineReady(host, info.engine);
                            const isCustom = !isBuiltinEngine(info.engine);
                            const selected = engineInput === uiKey;
                            return (
                              <button
                                key={info.engine}
                                type="button"
                                onClick={() => setEngineInput(uiKey)}
                                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition ${
                                  selected
                                    ? 'bg-[var(--accent)] text-white shadow-xs'
                                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                    ready ? (selected ? 'bg-emerald-200' : 'bg-[#34c759]') : 'bg-[var(--ink-3)]'
                                  }`}
                                />
                                <span className="truncate">{info.displayName || uiKey}</span>
                                {isCustom && (
                                  <span
                                    className={`shrink-0 rounded px-1 text-[9.5px] font-bold ${
                                      selected
                                        ? 'bg-white/20 text-white'
                                        : isPluginCliEngine(info)
                                          ? 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]'
                                          : 'bg-[var(--fill)] text-[var(--ink-2)]'
                                    }`}
                                  >
                                    {isPluginCliEngine(info) ? 'CLI' : 'API'}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}
                    <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                      {pick('切换引擎后，之前的上下文和当前代码目录都会完整保留。', 'Switching engines preserves all conversation context and workspace.')}
                    </p>
                  </div>
                )}
                {!isSimple && onSetPermission && (
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('执行权限', 'Execution Mode')}</label>
                    <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-solid)] p-1">
                      <button
                        type="button"
                        onClick={() => setPermInput('auto')}
                        className={`inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-semibold transition sm:text-xs ${
                          permInput === 'auto' ? 'bg-[var(--accent)] text-white shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        <Zap size={12} className={`shrink-0 ${permInput === 'auto' ? 'text-amber-200' : 'text-amber-500'}`} />
                        <span className="truncate">{pick('自动执行', 'Auto')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPermInput('ask')}
                        className={`inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-semibold transition sm:text-xs ${
                          permInput === 'ask' ? 'bg-[var(--accent)] text-white shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        <Shield size={12} className={`shrink-0 ${permInput === 'ask' ? 'text-white' : 'text-[var(--accent)]'}`} />
                        <span className="truncate">{pick('手动审批', 'Ask')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPermInput('readonly')}
                        className={`inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-semibold transition sm:text-xs ${
                          permInput === 'readonly' ? 'bg-[var(--accent)] text-white shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        <Lock size={12} className={`shrink-0 ${permInput === 'readonly' ? 'text-emerald-200' : 'text-emerald-600 dark:text-emerald-400'}`} />
                        <span className="truncate">{pick('只读', 'Read-only')}</span>
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-2)]">
                      {isPluginCliEngine(getEngineInfo(host, engineInput))
                        ? pick(
                            '本机插件 CLI 按所配命令参数在工作区运行，不经过 MuseDesk 工具审批弹窗；运行中可随时点击中断回收进程。',
                            'Plugin CLIs run in the workspace using their configured args without MuseDesk tool approval cards. Cancel anytime to stop the process tree.',
                          )
                        : getEngineInfo(host, engineInput)?.capabilities?.supportsTools === false
                          ? pick(
                              '当前引擎已关闭工作区工具，仅用于纯对话协作；重新开启工具后将按此处权限生效。',
                              'Workspace tools are turned off for this engine (chat only). This mode applies once tools are re-enabled.',
                            )
                          : permInput === 'auto'
                            ? pick(
                                '自动执行：在工作区安全范围内直接读写文件与运行命令（敏感路径始终拦截）。',
                                'Auto: reads/writes workspace files and runs commands automatically within safety guards.',
                              )
                            : permInput === 'ask'
                              ? pick(
                                  '手动审批：查阅文件、Skill 与记忆自动执行，写入文件或运行命令前会弹出确认卡片。',
                                  'Ask: read-only tools run automatically; file writes and commands prompt for your approval.',
                                )
                              : pick(
                                  '只读模式：仅允许查阅文件、检索记忆与加载 Skill，直接禁止写入文件与执行命令。',
                                  'Read-only: allows reading files, memory, and skills only; blocks file writes and commands.',
                                )}
                    </p>
                  </div>
                )}
                {!isSimple && onSetWorkspace && (
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('工作目录', 'Workspace Directory')}</label>
                    <div className="mb-1.5 flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setWsInput('__general__')}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                          isGeneralWs(wsInput)
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {pick('不绑定项目（通用）', 'General (Unbound)')}
                      </button>
                      {realWorkspaces.slice(0, 6).map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => setWsInput(w.rootPath)}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                            wsInput === w.rootPath
                              ? 'bg-[var(--accent)] text-white'
                              : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {w.name}
                        </button>
                      ))}
                    </div>
                    <input
                      value={wsInput === '__general__' ? '' : wsInput}
                      onChange={(e) => setWsInput(e.target.value)}
                      placeholder={pick('留空为通用目录，或输入项目绝对路径…', 'Leave blank for general workspace, or enter folder path…')}
                      className="h-8.5 w-full rounded-xl bg-[var(--surface-solid)] px-2.5 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
                    />
                  </div>
                )}

                {/* Ability Profile Editor */}
                <div ref={profileEditorAnchorRef} className="border-t border-[var(--sep)] pt-3.5">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Sparkles size={13} className="text-[var(--accent)] dark:text-[#60a5fa]" />
                      <span className="text-xs font-semibold text-[var(--ink)]">
                        {isSimple ? pick('员工简历与工作规程', 'Employee Profile') : pick('能力名片', 'Ability Profile')}
                      </span>
                    </div>
                  </div>
                  <AgentProfileEditor
                    value={profileDraft}
                    onChange={setProfileDraft}
                    skills={skills}
                    uiMode={uiMode}
                    surfaceTone="drawer"
                    onResetPreset={
                      canFillRoleTemplate && matchedRolePreset
                        ? () => {
                            const seed = matchedRolePreset.defaultProfile[langKey];
                            setProfileDraft({
                              summary: seed.summary ?? '',
                              instructions: seed.instructions ?? '',
                              strengths: [...(seed.strengths ?? [])],
                              examplePrompts: [...(seed.examplePrompts ?? [])],
                              boundSkills: [],
                              skillRefs: [],
                            });
                          }
                        : undefined
                    }
                    resetPresetLabel={
                      canFillRoleTemplate && matchedRolePreset
                        ? pick(
                            `按「${matchedRolePreset.labelZh}」填入参考名片`,
                            `Fill "${matchedRolePreset.labelEn}" template`,
                          )
                        : undefined
                    }
                  />
                </div>

                {/* Trusted Collaboration Partners Editor (visible in both Geek & Simple modes) */}
                <div
                  ref={trustedPartnersAnchorRef}
                  data-testid="trusted-partners-editor"
                  className="border-t border-[var(--sep)] pt-3.5"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Forward size={13} className="text-indigo-600 dark:text-indigo-300" />
                      <span className="text-xs font-semibold text-[var(--ink)]">
                        {pick(
                          `常用搭档（已选 ${normalizedDraftTrusted.length} 项）`,
                          `Trusted partners (${normalizedDraftTrusted.length} selected)`,
                        )}
                      </span>
                    </div>
                  </div>
                  <p className="mb-2 text-[11px] leading-relaxed text-[var(--ink-3)]">
                    {pick(
                      '勾选后，向这些搭档正式转交任务时将跳过确认弹窗直接发送。',
                      'Selected partners receive formal task handoffs without a confirmation prompt.',
                    )}
                  </p>
                  {currentPerm === 'readonly' && (
                    <div className="mb-2 flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                      <Info size={12.5} className="mt-0.5 shrink-0" />
                      <span>
                        {isSimple
                          ? pick(
                              '当前成员受限于只读权限，正式转交前仍会先请你确认。',
                              'This member is in read-only mode, so task handoffs still ask for your confirmation.',
                            )
                          : pick(
                              '当前处于只读模式：即使设置了常用搭档，发起正式转交（handoff）仍需每次手动确认。',
                              'Read-only mode is active: formal handoffs still ask for confirmation even for trusted partners.',
                            )}
                      </span>
                    </div>
                  )}
                  {hostPartnerCandidates.length === 0 ? (
                    <div className="rounded-xl bg-[var(--surface-solid)] px-3 py-2.5 text-xs text-[var(--ink-3)]">
                      {isSimple
                        ? pick('当前电脑还没有其他可协作的成员或群聊。', 'No other team members or groups on this computer yet.')
                        : pick('当前主机还没有其他可协作的助手或群聊。', 'No other assistants or groups on this host yet.')}
                    </div>
                  ) : (
                    <>
                      {hostPartnerCandidates.length > 6 && (
                        <div className="relative mb-2">
                          <Search
                            size={13}
                            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-3)]"
                          />
                          <input
                            value={partnerSearch}
                            onChange={(e) => setPartnerSearch(e.target.value)}
                            placeholder={
                              isSimple
                                ? pick('搜索成员或群聊名称…', 'Search members or groups…')
                                : pick('搜索助手或群聊名称…', 'Search assistants or groups…')
                            }
                            className="h-8.5 w-full rounded-xl bg-[var(--surface-solid)] pr-3 pl-8 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
                          />
                        </div>
                      )}
                      <div className="max-h-52 space-y-1 overflow-y-auto rounded-xl bg-[var(--surface-solid)] p-1.5">
                        {hostPartnerCandidates
                          .filter((cand) => {
                            const q = partnerSearch.trim().toLowerCase();
                            if (!q) return true;
                            const candAgent = cand.type === 'dm' ? agents.find((a) => a.id === cand.agentId) : undefined;
                            const label = `${cand.name} ${candAgent?.name ?? ''} ${candAgent?.role ?? ''}`.toLowerCase();
                            return label.includes(q);
                          })
                          .map((cand) => {
                            const checked = trustedDraft.includes(cand.id);
                            const candAgent = cand.type === 'dm' ? agents.find((a) => a.id === cand.agentId) : undefined;
                            const displayName = cand.type === 'dm' ? candAgent?.name || cand.name : cand.name;
                            const subLabel =
                              cand.type === 'group'
                                ? pick(`${cand.members.length} 位成员 · 群聊`, `${cand.members.length} members · Group`)
                                : candAgent?.role || (isSimple ? pick('团队成员', 'Team Member') : pick('助手', 'Assistant'));
                            return (
                              <button
                                key={cand.id}
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                data-testid="trusted-partner-option"
                                onClick={() =>
                                  setTrustedDraft((prev) =>
                                    prev.includes(cand.id)
                                      ? prev.filter((id) => id !== cand.id)
                                      : [...prev, cand.id],
                                  )
                                }
                                className={`flex min-h-[42px] w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition ${
                                  checked ? 'bg-[var(--accent-soft)]/70' : 'hover:bg-[var(--fill-2)]'
                                }`}
                              >
                                {cand.type === 'group' ? (
                                  <GroupAvatar
                                    members={
                                      cand.members
                                        .map((id) => agents.find((x) => x.id === id))
                                        .filter(Boolean) as Agent[]
                                    }
                                    fallbackName={displayName}
                                    size={26}
                                  />
                                ) : (
                                  <AgentAvatar
                                    name={displayName}
                                    grad={candAgent?.grad ?? 0}
                                    size={26}
                                  />
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-xs font-semibold text-[var(--ink)]">{displayName}</div>
                                  <div className="truncate text-[11px] text-[var(--ink-3)]">{subLabel}</div>
                                </div>
                                <span
                                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition ${
                                    checked
                                      ? 'bg-[var(--accent)] text-white'
                                      : 'border border-[var(--sep)] bg-transparent'
                                  }`}
                                >
                                  {checked && <Check size={11} strokeWidth={3} />}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {!editingProfile && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--ink-2)]">
                  {isSimple ? pick('员工简历', 'Employee Profile') : pick('能力名片', 'Ability Profile')}
                </span>
                <div className="flex items-center gap-1.5">
                  {onShareEmployee && (
                    <button
                      type="button"
                      data-testid="drawer-share-employee-btn"
                      onClick={() => onShareEmployee(dmAgent)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                    >
                      <Share2 size={11} />
                      {pick('分享名片', 'Share Card')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => enterProfileEdit('profile')}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                  >
                    <Pencil size={11} />
                    {pick('编辑', 'Edit')}
                  </button>
                </div>
              </div>
              <AgentProfileCard
                agent={dmAgent}
                variant="drawer"
                uiMode={uiMode}
                engineInfo={getEngineInfo(host, dmAgent.engine)}
                skills={skills}
                canDirectSend={canDirectSendExample}
                disabledReason={exampleDisabledReason}
                onRunPrompt={(prompt, mode) => {
                  onClose();
                  onRunExamplePrompt?.(prompt, mode);
                }}
                onEditProfile={() => enterProfileEdit('profile')}
              />
            </div>
          )}

          {!editingProfile && !isSimple && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('Agent 配置', 'Agent Configuration')}</span>
                <button
                  type="button"
                  onClick={() => enterProfileEdit(false)}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                >
                  <Pencil size={11} />
                  {pick('修改', 'Edit')}
                </button>
              </div>
              <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
                <div className="flex items-center justify-between gap-2 px-4 py-3">
                  <span className="shrink-0 text-xs font-medium text-[var(--ink-2)]">{pick('AI 引擎', 'AI Engine')}</span>
                  {(() => {
                    const info = getEngineInfo(host, dmAgent.engine);
                    return (
                      <div className="flex min-w-0 items-center gap-2">
                        {info?.model && !isBuiltinEngine(dmAgent.engine) && (
                          <span className="truncate font-mono text-[11px] text-[var(--ink-3)]">{info.model}</span>
                        )}
                        <EnginePill engine={dmAgent.engine} info={info} />
                      </div>
                    );
                  })()}
                </div>
                <div className="flex items-center justify-between px-4 py-3">
                  <span className="text-xs font-medium text-[var(--ink-2)]">{pick('执行权限', 'Execution Mode')}</span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                      currentPerm === 'readonly'
                        ? 'bg-emerald-500/12 text-[#065f46] dark:bg-emerald-500/18 dark:text-[#6ee7b7]'
                        : currentPerm === 'ask'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] dark:text-[#60a5fa]'
                          : 'bg-amber-500/14 text-amber-800 dark:bg-amber-500/18 dark:text-amber-300'
                    }`}
                  >
                    {currentPerm === 'readonly' ? (
                      <>
                        <Lock size={12} />
                        {pick('只读', 'Read-only')}
                      </>
                    ) : currentPerm === 'ask' ? (
                      <>
                        <Shield size={12} />
                        {pick('手动审批', 'Ask Approval')}
                      </>
                    ) : (
                      <>
                        <Zap size={12} />
                        {pick('自动执行', 'Auto Execute')}
                      </>
                    )}
                  </span>
                </div>
                <div className="space-y-1 px-4 py-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--ink-2)]">{pick('工作目录', 'Workspace Directory')}</span>
                    <span className="text-[11px] text-[var(--ink-3)]">{pick(`运行在 ${host.name}`, `Running on ${host.name}`)}</span>
                  </div>
                  <div className="flex items-start gap-1.5 pt-0.5 font-mono text-xs font-medium break-all text-[var(--ink)]">
                    <FolderOpen size={13} className="mt-0.5 shrink-0 text-[var(--ink-3)]" />
                    <span>
                      {isGeneralWs(dmAgent.workspace)
                        ? pick('不绑定项目（通用目录）', 'General (Unbound)')
                        : dmAgent.workspace}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {!editingProfile && onSetPlatformAdmin && (() => {
            const isAdmin = Boolean(dmAgent.isPlatformAdmin);
            const existingAdmin = agents.find(
              (a) => a.hostId === dmAgent.hostId && a.id !== dmAgent.id && a.isPlatformAdmin,
            );
            return (
              <div
                data-testid="platform-admin-section"
                className={`space-y-2 rounded-2xl border px-4 py-3.5 transition ${
                  isAdmin
                    ? 'border-indigo-500/30 bg-indigo-500/[0.06] dark:border-indigo-400/25 dark:bg-indigo-500/12'
                    : 'border-[var(--sep)] bg-[var(--fill-2)]'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]">
                      <ShieldCheck size={14} aria-hidden="true" />
                    </span>
                    <span className="truncate text-sm font-semibold text-[var(--ink)]">
                      {isSimple
                        ? pick('平台总管权限', 'Platform Manager')
                        : pick('平台秘书（控制面 MCP）', 'Platform Secretary (Control Plane)')}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isAdmin}
                    data-testid="platform-admin-switch"
                    onClick={() => {
                      if (isAdmin) {
                        onSetPlatformAdmin(dmAgent.id, false);
                      } else {
                        setConfirmPlatformAdmin(true);
                      }
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                      isAdmin ? 'bg-[var(--accent)] dark:bg-[#0068d6]' : 'bg-[var(--fill-strong)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                        isAdmin ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                  {isSimple
                    ? pick(
                        '开启后，你可以直接发消息让 TA 帮你新建员工、配技能和拉项目群（每次创建前都会先请你确认）。',
                        'When enabled, ask this member to create employees, assign skills, and start project groups—with your approval before every change.',
                      )
                    : pick(
                        '开启后向该 Agent 注入平台只读查询与批量编排工具，严守单账号与审批护栏。',
                        'Exposes read-only inventory and batch orchestration tools to this Agent, enforced by single-account and approval guards.',
                      )}
                </p>
                {!isAdmin && existingAdmin && (
                  <div className="flex items-start gap-1.5 rounded-xl bg-[var(--surface-solid)]/80 px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8">
                    <Info size={13} className="mt-0.5 shrink-0 text-[#3730a3] dark:text-[#c7d2fe]" />
                    <span>
                      {isSimple
                        ? pick(
                            `当前由「${existingAdmin.name}」担任平台总管，开启将自动移交权限。`,
                            `Currently assigned to "${existingAdmin.name}" (enabling transfers the role).`,
                          )
                        : pick(
                            `当前平台秘书为「${existingAdmin.name}」，开启将自动移交权限。`,
                            `Current secretary: "${existingAdmin.name}" (enabling transfers access).`,
                          )}
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          {!editingProfile && (
            <div data-testid="trusted-partners-view">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--ink-2)]">
                  {isSimple
                    ? pick('常用协作搭档', 'Trusted Collaboration Partners')
                    : pick('跨会话协作 · 常用搭档', 'Cross-Thread Relay · Trusted Partners')}
                </span>
                <button
                  type="button"
                  onClick={() => enterProfileEdit('partners')}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                >
                  <Pencil size={11} />
                  {pick('编辑', 'Edit')}
                </button>
              </div>
              <div className="space-y-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3">
                {currentPerm === 'readonly' && (
                  <div className="flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                    <Info size={13} className="mt-0.5 shrink-0" />
                    <span>
                      {isSimple
                        ? pick(
                            '当前成员受限于只读权限，正式转交前仍会先请你确认。',
                            'This member is in read-only mode, so task handoffs still ask for your confirmation.',
                          )
                        : pick(
                            '当前处于只读模式：即使设置了常用搭档，发起正式转交（handoff）仍需每次手动确认。',
                            'Read-only mode is active: formal handoffs still ask for confirmation even for trusted partners.',
                          )}
                    </span>
                  </div>
                )}
                <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                  {activeTrustedThreads.length === 0
                    ? pick(
                        '未设置常用搭档，正式转交前将先请你确认。',
                        'No trusted partners yet. You will be asked before formal task handoffs.',
                      )
                    : isSimple
                      ? pick(
                          '向以下常用搭档正式转交任务时，无需每次弹窗确认；普通通知默认直接发送。',
                          'Task handoffs to these partners send without asking each time. Regular notices send directly.',
                        )
                      : pick(
                          '向以下搭档正式转交（handoff）时免确认直接发出；同步通知默认直接发出。',
                          'Formal handoffs to these partners send without asking. Sync notices send directly by default.',
                        )}
                </p>
                {activeTrustedThreads.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeTrustedThreads.map((pt) => {
                      const ptAgent = pt.type === 'dm' ? agents.find((a) => a.id === pt.agentId) : undefined;
                      const ptName = pt.type === 'dm' ? ptAgent?.name || pt.name : pt.name;
                      return (
                        <span
                          key={pt.id}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] ring-1 ring-black/6 dark:ring-white/10"
                        >
                          {pt.type === 'group' ? (
                            <GroupAvatar
                              members={
                                pt.members
                                  .map((id) => agents.find((x) => x.id === id))
                                  .filter(Boolean) as Agent[]
                              }
                              fallbackName={ptName}
                              size={18}
                            />
                          ) : (
                            <AgentAvatar name={ptName} grad={ptAgent?.grad ?? 0} size={18} />
                          )}
                          <span className="truncate">{ptName}</span>
                          {pt.type === 'group' && (
                            <span className="shrink-0 text-[10.5px] text-[var(--ink-3)]">
                              · {pick('群聊', 'Group')}
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('所在群聊', 'Groups')}</div>
            <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
              {threads.filter((g) => g.type === 'group' && g.members.includes(dmAgent.id)).length === 0 ? (
                <div className="px-4 py-3 text-xs text-[var(--ink-3)]">{pick('还没有加入群聊', 'Not in any group yet')}</div>
              ) : (
                threads
                  .filter((g) => g.type === 'group' && g.members.includes(dmAgent.id))
                  .map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onGotoThread(g.id);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--fill)]"
                    >
                      <GroupAvatar
                        members={g.members.map((id) => agents.find((x) => x.id === id)).filter(Boolean) as Agent[]}
                        fallbackName={g.name}
                        size={30}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{g.name}</div>
                        <div className="text-xs text-[var(--ink-2)]">{pick(`${g.members.length} 位成员`, `${g.members.length} members`)}</div>
                      </div>
                      <ChevronRight size={15} className="text-[var(--ink-3)]" />
                    </button>
                  ))
              )}
            </div>
          </div>

          {(onClearThread || onDeleteAgent) && (
            <div className="space-y-2 pt-2">
              <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('对话与管理', 'Thread & Management')}</div>
              {onClearThread && (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-[var(--fill)]"
                >
                  <Eraser size={15} className="shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--ink)]">
                      {pick('清空对话记录', 'Clear Conversation')}
                    </div>
                    <div className="text-xs text-[var(--ink-2)]">
                      {isSimple
                        ? pick('重置上下文开启新话题，保留当前成员', 'Start a fresh topic while keeping this member')
                        : pick('重置上下文开启新话题，保留 Agent 与工作目录', 'Start a fresh topic while keeping this Agent and workspace')}
                    </div>
                  </div>
                </button>
              )}
              {onDeleteAgent && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
                >
                  <Trash2 size={15} className="shrink-0 text-red-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-red-500">
                      {isSimple ? pick('移除此员工', 'Remove Employee') : pick('删除此 Agent', 'Delete Agent')}
                    </div>
                    <div className="text-xs text-[var(--ink-2)]">
                      {isSimple
                        ? pick('仅移除这位员工和单聊记录，你的本地文件不受影响', 'Removes only this employee and chat; your local files stay untouched')
                        : pick('只移除这个联系人和单聊记录，不会动本地代码和原终端的历史记录', 'Removes only this contact and chat; your local code and terminal history stay intact')}
                    </div>
                  </div>
                </button>
              )}
            </div>
          )}

          <ConfirmDialog
            open={confirmClear}
            tone="warning"
            title={pick('确认清空当前对话？', 'Clear this conversation?')}
            description={
              isSimple
                ? pick('会清空这段对话重新开始，员工简历和你的本地文件不受影响。', 'Clears this conversation to start fresh; employee profile and local files stay untouched.')
                : pick('会清空这段对话重新开始，Agent 设置和本地代码都不会受影响。', 'Clears this conversation to start fresh; your Agent settings and local code stay intact.')
            }
            confirmLabel={pick('确认清空', 'Clear')}
            onCancel={() => setConfirmClear(false)}
            onConfirm={() => {
              onClearThread?.(thread.id);
              setConfirmClear(false);
              onClose();
            }}
          />

          <ConfirmDialog
            open={confirmDelete}
            tone="danger"
            title={
              isSimple
                ? pick(`确认移除「${dmAgent.name}」？`, `Remove "${dmAgent.name}"?`)
                : pick(`确认删除「${dmAgent.name}」？`, `Delete "${dmAgent.name}"?`)
            }
            description={
              isSimple
                ? pick('仅移除这位员工和单聊记录，你的本地文件不受影响。', 'Removes only this employee and chat. Your local files stay untouched.')
                : pick('只移除这个联系人和单聊记录，不会删除本地代码仓库和原终端的历史记录。', 'Removes only this Agent contact and thread. Your local code and terminal history stay intact.')
            }
            confirmLabel={isSimple ? pick('确认移除', 'Remove') : pick('确认删除', 'Delete')}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={() => {
              onDeleteAgent?.(dmAgent.id);
              setConfirmDelete(false);
              onClose();
            }}
          />

          {typeof document !== 'undefined' &&
            createPortal(
              <AnimatePresence>
                {confirmPlatformAdmin && (() => {
                  const existingAdmin = agents.find(
                    (a) => a.hostId === dmAgent.hostId && a.id !== dmAgent.id && a.isPlatformAdmin,
                  );
                  const isTransfer = Boolean(existingAdmin);
                  const titleText = isTransfer
                    ? isSimple
                      ? pick(
                          `将平台总管权限移交给「${dmAgent.name}」？`,
                          `Transfer Platform Manager to "${dmAgent.name}"?`,
                        )
                      : pick(
                          `将平台秘书权限移交给「${dmAgent.name}」？`,
                          `Transfer Platform Secretary to "${dmAgent.name}"?`,
                        )
                    : isSimple
                      ? pick(
                          `授予「${dmAgent.name}」平台总管权限？`,
                          `Grant Platform Manager to "${dmAgent.name}"?`,
                        )
                      : pick(
                          `授予「${dmAgent.name}」平台秘书权限？`,
                          `Grant Platform Secretary to "${dmAgent.name}"?`,
                        );
                  const descText = isTransfer
                    ? isSimple
                      ? pick(
                          `当前「${existingAdmin!.name}」已是平台总管，建议每个账号只保留 1 位专职总管。确认后将自动收回「${existingAdmin!.name}」的权限并授予「${dmAgent.name}」，不影响「${existingAdmin!.name}」已有的聊天记录。`,
                          `"${existingAdmin!.name}" currently holds this role (one dedicated manager per account is recommended). Confirming revokes access from "${existingAdmin!.name}" and grants it to "${dmAgent.name}" without touching chat history.`,
                        )
                      : pick(
                          `当前「${existingAdmin!.name}」已是平台秘书，建议每个账号只保留 1 位专职秘书。确认后将自动收回「${existingAdmin!.name}」的权限并授予「${dmAgent.name}」，不影响「${existingAdmin!.name}」已有的聊天记录。`,
                          `"${existingAdmin!.name}" currently holds this role (one dedicated secretary per account is recommended). Confirming revokes access from "${existingAdmin!.name}" and grants it to "${dmAgent.name}" without touching chat history.`,
                        )
                    : isSimple
                      ? pick(
                          `开启后，你可以直接发消息让「${dmAgent.name}」帮你新建员工、配技能和拉项目群。每次创建前都会弹出汇总确认卡，由你批准才会执行；无法删除员工或群聊，也不会跨账号操作。`,
                          `You can ask "${dmAgent.name}" to create employees, assign skills, and start project groups. Every batch shows a summary card for your approval first; deleting members/groups or crossing accounts is blocked.`,
                        )
                      : pick(
                          `开启后，将为「${dmAgent.name}」开放只读查询与批量编排控制面工具。所有新建员工和群聊均需你点选汇总审批卡才会落库，严守单账号隔离、禁止提权与本机不可删审计。`,
                          `Enables read-only inventory and batch orchestration tools for "${dmAgent.name}". All creations require your approval card and stay within single-account, non-escalation, and append-only audit guards.`,
                        );
                  const ctaText = isTransfer
                    ? pick('确认移交', 'Transfer')
                    : pick('确认开启', 'Enable');
                  return (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      onMouseDown={(e) => {
                        if (e.target === e.currentTarget) setConfirmPlatformAdmin(false);
                      }}
                      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
                    >
                      <motion.div
                        role="dialog"
                        aria-modal="true"
                        data-testid="platform-admin-confirm-dialog"
                        initial={{ opacity: 0, scale: 0.94, y: 12 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 8 }}
                        transition={APPLE_SPRING}
                        className="w-full max-w-[380px] rounded-[24px] bg-[var(--surface-solid)] p-5 text-center shadow-[0_32px_70px_-16px_rgba(0,0,0,0.45)] ring-1 ring-black/8 dark:ring-white/12"
                      >
                        <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]">
                          <ShieldCheck size={22} />
                        </div>
                        <h3 className="mt-3 text-[16px] font-bold tracking-tight text-[var(--ink)]">
                          {titleText}
                        </h3>
                        <p className="mt-2 text-left text-xs leading-relaxed text-[var(--ink-2)]">
                          {descText}
                        </p>
                        <div className="mt-5 flex gap-2.5">
                          <button
                            type="button"
                            onClick={() => setConfirmPlatformAdmin(false)}
                            className="h-10 flex-1 rounded-full bg-[var(--fill)] text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
                          >
                            {pick('取消', 'Cancel')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSetPlatformAdmin?.(dmAgent.id, true);
                              setConfirmPlatformAdmin(false);
                            }}
                            className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-semibold text-white transition hover:brightness-110 dark:bg-[#0068d6]"
                          >
                            {ctaText}
                          </button>
                        </div>
                      </motion.div>
                    </motion.div>
                  );
                })()}
              </AnimatePresence>,
              document.body,
            )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col items-center py-2 text-center">
            <GroupAvatar
              members={thread.members.map((id) => agents.find((x) => x.id === id)).filter(Boolean) as Agent[]}
              fallbackName={thread.name}
              size={74}
            />
            {!editingGroupName ? (
              <div className="mt-2.5 flex items-center gap-1.5">
                <span className="text-xl font-bold">{thread.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setGroupNameInput(thread.name);
                    setEditingGroupName(true);
                  }}
                  title="修改群聊名称"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                >
                  <Pencil size={13} />
                </button>
              </div>
            ) : (
              <div className="mt-3 flex w-full items-center gap-1.5">
                <input
                  value={groupNameInput}
                  onChange={(e) => setGroupNameInput(e.target.value)}
                  className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--fill-2)] px-3 text-sm font-medium outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
                <button
                  type="button"
                  disabled={!groupNameInput.trim() || groupNameInput.trim() === thread.name}
                  onClick={() => {
                    onUpdateGroup(thread.id, 'rename', groupNameInput.trim());
                    setEditingGroupName(false);
                  }}
                  className="h-9 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-white disabled:opacity-40"
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGroupNameInput(thread.name);
                    setEditingGroupName(false);
                  }}
                  className="h-9 rounded-xl bg-[var(--fill)] px-2.5 text-xs font-semibold text-[var(--ink-2)]"
                >
                  取消
                </button>
              </div>
            )}
            <div className="mt-0.5 text-xs text-[var(--ink-2)]">
              {isSimple
                ? pick(`${thread.members.length} 位成员`, `${thread.members.length} members`)
                : pick(`${thread.members.length} 位成员 · 共用工作目录`, `${thread.members.length} members · Shared workspace`)}
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('成员', 'Members')}</div>
            <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
              {thread.members.map((id) => {
                const a = agents.find((x) => x.id === id);
                if (!a) return null;
                const isLead = thread.lead === id;
                const strengths = a.profile?.strengths ?? [];
                return (
                  <div key={id} className="flex items-start gap-3 px-3.5 py-2.5">
                    <span className="shrink-0 pt-0.5">
                      <AgentAvatar name={a.name} grad={a.grad} size={34} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                          <span className="truncate">{a.name}</span>
                          {isSimple && <AIBadge />}
                          {isLead && (
                            <span className="shrink-0 rounded-full bg-[var(--fill-strong)] px-2 py-0.5 text-[10.5px]">
                              {pick('组长', 'Lead')}
                            </span>
                          )}
                        </div>
                        {!isLead && (
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateGroup(thread.id, 'setLead', a.rawId);
                                onClose();
                              }}
                              className="rounded-md px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                            >
                              {pick('设为组长', 'Set lead')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateGroup(thread.id, 'remove', a.rawId);
                                onClose();
                              }}
                              className="rounded-md px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-500/10"
                            >
                              {pick('移出', 'Remove')}
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-3)]">
                        {isSimple ? a.role : `${a.role} · ${a.engine}`}
                      </div>
                      {a.profile?.summary && (
                        <div className="mt-0.5 line-clamp-1 text-xs text-[var(--ink-2)]" title={a.profile.summary}>
                          {a.profile.summary}
                        </div>
                      )}
                      {strengths.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {strengths.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/10"
                            >
                              {tag}
                            </span>
                          ))}
                          {strengths.length > 3 && (
                            <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-3)]">
                              +{strengths.length - 3}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('拉人进群', 'Add Members')}</div>
            <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
              {hostAgents.filter((a) => !thread.members.includes(a.id)).length === 0 ? (
                <div className="px-4 py-3 text-xs text-[var(--ink-3)]">
                  {isSimple
                    ? pick('团队成员都已在群里了', 'All team members are already in this group')
                    : pick('当前主机的所有 Agent 都在群里了', 'All Agents on this host are already in the group')}
                </div>
              ) : (
                hostAgents
                  .filter((a) => !thread.members.includes(a.id))
                  .map((a) => {
                    const strengths = a.profile?.strengths ?? [];
                    return (
                      <div key={a.id} className="flex items-start gap-3 px-3.5 py-2.5">
                        <span className="shrink-0 pt-0.5">
                          <AgentAvatar name={a.name} grad={a.grad} size={34} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-sm font-medium">
                            <span className="truncate">{a.name}</span>
                            {isSimple && <AIBadge />}
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-3)]">
                            {isSimple ? a.role : `${a.role} · ${a.engine}`}
                          </div>
                          {a.profile?.summary && (
                            <div className="mt-0.5 line-clamp-1 text-xs text-[var(--ink-2)]" title={a.profile.summary}>
                              {a.profile.summary}
                            </div>
                          )}
                          {strengths.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {strengths.slice(0, 3).map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/10"
                                >
                                  {tag}
                                </span>
                              ))}
                              {strengths.length > 3 && (
                                <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-3)]">
                                  +{strengths.length - 3}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateGroup(thread.id, 'add', a.rawId);
                            onClose();
                          }}
                          className="mt-0.5 inline-flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white"
                          aria-label={pick(`拉 ${a.name} 进群`, `Add ${a.name} to group`)}
                        >
                          <Plus size={15} />
                        </button>
                      </div>
                    );
                  })
              )}
            </div>
            <p className="mt-2 text-xs text-[var(--ink-2)]">
              {isSimple
                ? pick(
                    '群内助手共享对话记录，按各自擅长分工协作。',
                    'Group assistants share context and collaborate by their roles.',
                  )
                : pick(
                    '全群共用一份代码，写入租约保证同一时刻只有一位成员改文件。',
                    'Members share one workspace; a write lease ensures only one member edits files at a time.',
                  )}
            </p>
          </div>

          {thread.type === 'group' && !thread.workflow && onSetGroupRelayLimit && (
            <div data-testid="group-relay-limit-section" className="space-y-2 pt-2">
              <div className="text-xs font-semibold text-[var(--ink-2)]">
                {pick('协作轮次上限', 'Relay Turn Limit')}
              </div>
              <div
                role="radiogroup"
                aria-label={pick('协作轮次上限', 'Relay Turn Limit')}
                data-testid="group-relay-limit-control"
                className="grid grid-cols-2 gap-2 rounded-2xl bg-[var(--fill-2)] p-1.5"
              >
                {([8, 15] as const).map((limit) => {
                  const selected = limit === 15 ? thread.relayMaxTurns === 15 : thread.relayMaxTurns !== 15;
                  const hostOffline = host.status !== 'online';
                  return (
                    <button
                      key={limit}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`group-relay-limit-${limit}`}
                      disabled={hostOffline}
                      onClick={() => {
                        if (hostOffline || selected) return;
                        onSetGroupRelayLimit(thread.id, limit);
                      }}
                      className={`rounded-xl px-3 py-2.5 text-left transition ${
                        selected
                          ? 'bg-[var(--accent)] text-white shadow-xs dark:bg-[#0068d6]'
                          : 'bg-transparent text-[var(--ink)] hover:bg-[var(--fill)]'
                      } ${hostOffline ? 'cursor-not-allowed opacity-55' : ''}`}
                    >
                      <div className={`text-xs font-semibold ${selected ? 'text-white' : 'text-[var(--ink)]'}`}>
                        {limit === 8 ? pick('普通协作', 'Standard') : pick('深度讨论', 'Deep Discussion')}
                      </div>
                      <div className={`mt-0.5 text-[11px] ${selected ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                        {limit === 8
                          ? pick('8 轮暂停确认', 'Pause at 8 turns')
                          : pick('15 轮暂停确认', 'Pause at 15 turns')}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                {host.status !== 'online'
                  ? pick(
                      '主机当前离线，恢复在线后可调整协作轮次上限。',
                      'Host is offline. Reconnect to change the relay turn limit.',
                    )
                  : pick(
                      '按群内成员实际发言次数计算。达到上限后会展示阶段小结并暂停，你可以随时点“继续 10 轮”接着讨论。',
                      'Counts actual member replies in one relay wave. When reached, the group pauses with a progress summary so you can continue 10 more turns anytime.',
                    )}
              </p>
            </div>
          )}

          {(onClearThread || onDeleteGroup) && (
            <div className="space-y-2 pt-2">
              <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('群聊管理', 'Group Management')}</div>
              {onClearThread && (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-[var(--fill)]"
                >
                  <Eraser size={15} className="shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--ink)]">{pick('清空群聊记录', 'Clear Group Chat')}</div>
                    <div className="text-xs text-[var(--ink-2)]">{pick('重置全群上下文开启新话题，成员配置保持不变', 'Resets group context for a fresh topic; members stay unchanged')}</div>
                  </div>
                </button>
              )}
              {onDeleteGroup && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
                >
                  <Trash2 size={15} className="shrink-0 text-red-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-red-500">{pick('解散此群聊', 'Dissolve Group')}</div>
                    <div className="text-xs text-[var(--ink-2)]">{pick('仅解散群聊会话，群内 Agent 及其单聊均保留', 'Dissolves only this group thread; all member Agents remain intact')}</div>
                  </div>
                </button>
              )}
            </div>
          )}

          <ConfirmDialog
            open={confirmClear}
            tone="warning"
            title={pick('确认清空群聊记录？', 'Clear group conversation?')}
            description={
              isSimple
                ? pick('将重置全群上下文开启新话题，群成员与你的本地文件不受影响。', 'Resets shared group context for a new topic; members and your local files stay untouched.')
                : pick('将重置全群上下文开启新话题，群成员与本地代码不受影响。', 'Resets shared group context for a new topic; members and local code stay intact.')
            }
            confirmLabel={pick('确认清空', 'Clear')}
            onCancel={() => setConfirmClear(false)}
            onConfirm={() => {
              onClearThread?.(thread.id);
              setConfirmClear(false);
              onClose();
            }}
          />

          <ConfirmDialog
            open={confirmDelete}
            tone="danger"
            title={pick(`确认解散「${thread.name}」？`, `Dissolve "${thread.name}"?`)}
            description={pick('仅解散该群聊，群内所有 Agent 及其各自单聊均会完整保留。', 'Only removes this group thread; all individual Agents and DMs remain intact.')}
            confirmLabel={pick('确认解散', 'Dissolve')}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={() => {
              onDeleteGroup?.(thread.id);
              setConfirmDelete(false);
              onClose();
            }}
          />
        </div>
      )}
    </DrawerShell>
  );
}

export function DiffDrawer({
  open,
  onClose,
  diff,
  onCommit,
}: {
  open: boolean;
  onClose: () => void;
  diff: DiffState;
  onCommit: () => void;
}) {
  return (
    <DrawerShell
      open={open}
      onClose={onClose}
      title="代码改动"
      footer={
        <>
          <button type="button" onClick={onClose} className="h-9.5 rounded-full bg-[var(--fill)] px-4 text-sm font-semibold">
            关闭
          </button>
          <button
            type="button"
            onClick={() => {
              onCommit();
              onClose();
            }}
            className="h-9.5 rounded-full bg-[var(--accent)] px-4.5 text-sm font-semibold text-white"
          >
            提交代码
          </button>
        </>
      }
    >
      <p className="mb-3 text-xs text-[var(--ink-2)]">
        {diff.loading
          ? '正在向主机获取 Git 状态…'
          : diff.changedFiles.length > 0
            ? `分支 ${diff.branch}，共 ${diff.changedFiles.length} 个改动文件。`
            : `分支 ${diff.branch || 'HEAD'} 干净，暂无未提交改动。`}
      </p>

      <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
        {diff.changedFiles.length === 0 ? (
          <div className="px-4 py-3 text-xs text-[var(--ink-3)]">{diff.loading ? '读取中…' : '暂无未提交改动'}</div>
        ) : (
          diff.changedFiles.map((f) => (
            <div key={f} className="flex items-center justify-between gap-2 px-4 py-2.5">
              <span className="truncate font-mono text-xs font-medium">{f}</span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold text-amber-500">变更</span>
            </div>
          ))
        )}
      </div>

      <div className="mt-3.5 overflow-x-auto rounded-2xl bg-[#14161f] py-3 font-mono text-xs leading-6 text-zinc-200">
        {diff.diffText ? (
          diff.diffText
            .split('\n')
            .slice(0, 140)
            .map((line, i) => (
              <div
                key={i}
                className={`px-4 whitespace-pre ${
                  line.startsWith('+') && !line.startsWith('+++')
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : line.startsWith('@@')
                      ? 'text-zinc-500'
                      : ''
                }`}
              >
                {line || ' '}
              </div>
            ))
        ) : (
          <div className="px-4 text-zinc-500">{diff.loading ? '等待主机返回 diff…' : '工作区干净'}</div>
        )}
      </div>
    </DrawerShell>
  );
}
