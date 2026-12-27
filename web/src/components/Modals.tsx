import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderGit2,
  Layers,
  Loader2,
  PauseCircle,
  Plug,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import { getMuseDeskPlugins } from '@musedesk/core';
import { api } from '@/lib/api';
import { copyTextWithFallback } from '@/lib/contact';
import {
  detectDefaultInstallPlatform,
  formatNodeVersion,
  resolveInstallCommand,
  type InstallPlatform,
} from '@/lib/installPlatform';
import {
  APPLE_SPRING,
  BUILTIN_ENGINES,
  ENGINE_FULL,
  fmtCountdown,
  getCustomApiEngines,
  getCustomHostEngines,
  getCustomPluginCliEngines,
  getEngineDisplayName,
  getEngineInfo,
  getFirstReadyEngine,
  getRolePreset,
  isBuiltinEngine,
  isEngineReady,
  isPluginCliEngine,
  isProfileEmpty,
  normalizeAgentProfile,
  ROLE_PRESETS,
  toUIEngineKey,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { BillingSlot } from '@/plugins/edition';
import type { WsConnectionStatus } from '@/lib/ws';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, EngineLogo, HostIcon } from '@/components/Avatar';
import { AgentProfileEditor } from '@/components/AgentProfileEditor';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { HostDiagnosticsSection } from '@/components/HostDiagnosticsSection';
import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import { UIModeSwitcher } from '@/components/UIModeSwitcher';
import {
  formatVersionBadge,
  isUpgradeBusyPhase,
  type NodeUpgradeState,
  type UpgradeTarget,
} from '@/lib/nodeUpgrade';
import {
  defaultCustomStepTitle,
  resolveTemplateLineup,
  WORKFLOW_TEMPLATES,
} from '@/lib/workflowTemplates';
import type { UIMode } from '@/lib/uiMode';
import type {
  Agent,
  AgentProfile,
  EngineKey,
  GroupWorkflowCreateInput,
  Host,
  HostDiagnosticsState,
  PairCodeResponse,
  Skill,
  User,
  WorkflowAutoHirePreset,
  WorkflowGateMode,
  WorkspaceInfo,
} from '@/types/musedesk';

function ModalShell({ open, onClose, wide, children }: { open: boolean; onClose: () => void; wide?: boolean; children: ReactNode }) {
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
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/25 p-4 backdrop-blur-md sm:p-5"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={APPLE_SPRING}
            className={`max-h-[calc(100vh-32px)] w-full overflow-y-auto rounded-[28px] bg-[var(--surface-solid)] p-5 shadow-[0_32px_70px_-16px_rgba(0,0,0,0.3)] ring-1 ring-black/5 sm:max-h-[calc(100vh-40px)] sm:p-6 dark:ring-white/10 ${
              wide ? 'max-w-[540px]' : 'max-w-[450px]'
            }`}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function CreateAgentModal({
  open,
  onClose,
  host,
  existingCount,
  workspaces = [],
  skills = [],
  defaultWorkspacePath = '',
  wsStatus = 'connected',
  probingEngines = false,
  creating = false,
  uiMode = 'geek',
  onSwitchToGeek,
  onOpenTalentStudio,
  onOpenEngines,
  onRefreshEngines,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  existingCount: number;
  workspaces?: WorkspaceInfo[];
  skills?: Skill[];
  defaultWorkspacePath?: string;
  wsStatus?: WsConnectionStatus;
  probingEngines?: boolean;
  creating?: boolean;
  uiMode?: UIMode;
  onSwitchToGeek?: () => void;
  onOpenTalentStudio?: () => void;
  onOpenEngines?: () => void;
  onRefreshEngines?: () => void;
  onCreate: (name: string, role: string, engine: EngineKey, workspacePath?: string, profile?: AgentProfile) => boolean | void;
}) {
  const { pick, locale } = useT();
  const isSimple = uiMode === 'simple';
  const langKey = locale === 'zh-CN' ? 'zh' : 'en';
  const defaultPreset = getRolePreset(isSimple ? 'daily-organizer' : 'frontend') ?? ROLE_PRESETS[0];
  const presetSeed = (presetKey: string): AgentProfile => {
    const p = getRolePreset(presetKey);
    if (!p || p.key === 'custom') {
      return { summary: '', instructions: '', strengths: [], examplePrompts: [], boundSkills: [], skillRefs: [] };
    }
    const seed = p.defaultProfile[langKey];
    return {
      summary: seed.summary ?? '',
      instructions: seed.instructions ?? '',
      strengths: [...(seed.strengths ?? [])],
      examplePrompts: [...(seed.examplePrompts ?? [])],
      boundSkills: [],
      skillRefs: [],
    };
  };

  const preferred = getFirstReadyEngine(host) || 'Antigravity';
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [presetKey, setPresetKey] = useState(defaultPreset.key);
  const [profile, setProfile] = useState<AgentProfile>(() => presetSeed(defaultPreset.key));
  const [profileTouched, setProfileTouched] = useState(false);
  const [profileExpanded, setProfileExpanded] = useState(false);
  const [engine, setEngine] = useState<EngineKey>(preferred);
  const [engineTouched, setEngineTouched] = useState(false);
  const [workspacePath, setWorkspacePath] = useState(defaultWorkspacePath);
  const [submitted, setSubmitted] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState('');

  const realWorkspaces = workspaces.filter(
    (w) => w.id !== 'ws_shared' && w.rootPath && w.name !== 'Codex 任务区' && w.name !== 'Claude 临时工作区',
  );
  const officePresets = ROLE_PRESETS.filter((p) => p.group === 'office');
  const engineeringPresets = ROLE_PRESETS.filter((p) => p.group === 'engineering');
  const activePreset = getRolePreset(presetKey) ?? defaultPreset;
  const activeRoleLabel = langKey === 'en' ? activePreset.labelEn : activePreset.labelZh;
  const activeDefaultName = langKey === 'en' ? activePreset.defEn : activePreset.defZh;

  useEffect(() => {
    if (open) {
      const initialPreset = getRolePreset(uiMode === 'simple' ? 'daily-organizer' : 'frontend') ?? ROLE_PRESETS[0];
      setName('');
      setNameTouched(false);
      setPresetKey(initialPreset.key);
      setProfile(presetSeed(initialPreset.key));
      setProfileTouched(false);
      setProfileExpanded(false);
      setEngine(getFirstReadyEngine(host) || 'Antigravity');
      setEngineTouched(false);
      setWorkspacePath(defaultWorkspacePath || '__general__');
      setSubmitted(false);
    }
    // Intentionally omit uiMode so switching Simple -> Geek in-place never wipes draft inputs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // If user switches locale while modal is open and hasn't customized profile, refresh preset seed language
  useEffect(() => {
    if (!open || profileTouched) return;
    setProfile(presetSeed(presetKey));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [langKey]);

  useEffect(() => {
    if (submitted && !creating && open) {
      setSubmitted(false);
      onClose();
    }
  }, [submitted, creating, open, onClose]);

  const handleSelectPreset = (nextKey: string) => {
    const nextPreset = getRolePreset(nextKey);
    if (!nextPreset) return;
    setPresetKey(nextPreset.key);
    const nextDefName = langKey === 'en' ? nextPreset.defEn : nextPreset.defZh;
    if (!nameTouched) {
      setName(nextDefName);
    }
    if (!profileTouched) {
      setProfile(presetSeed(nextPreset.key));
    }
  };

  useEffect(() => {
    if (!open || !host || engineTouched) return;
    if (!isEngineReady(host, engine)) {
      const firstReady = getFirstReadyEngine(host);
      if (firstReady) setEngine(firstReady);
    }
  }, [open, host, engine, engineTouched]);

  const customEngines = getCustomHostEngines(host);
  const apiEngines = getCustomApiEngines(host);
  const pluginCliEngines = getCustomPluginCliEngines(host);
  const resolvedEngine: EngineKey = isSimple
    ? isEngineReady(host, engine)
      ? engine
      : getFirstReadyEngine(host) || engine
    : engine;
  const logged = isEngineReady(host, resolvedEngine);
  const selectedEngineInfo = getEngineInfo(host, resolvedEngine);
  const selectedIsBuiltin = isBuiltinEngine(resolvedEngine);
  const selectedDisplayName = getEngineDisplayName(host, resolvedEngine, selectedIsBuiltin);
  const isConnecting = wsStatus === 'connecting' || wsStatus === 'reconnecting';
  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  const canCreate = hostOnline && !probingEngines && logged && !creating;

  const buttonLabel = creating
    ? isSimple
      ? pick('入职中…', 'Hiring…')
      : pick('创建中…', 'Creating…')
    : isConnecting
      ? pick('连接中…', 'Connecting…')
      : probingEngines
        ? isSimple
          ? pick('准备中…', 'Checking…')
          : pick('检测终端中…', 'Checking CLIs…')
        : !hostOnline
          ? isSimple
            ? pick('电脑未在线', 'Computer offline')
            : pick('主机未在线', 'Host offline')
          : !logged
            ? isSimple
              ? pick('AI 服务未就绪', 'AI service unavailable')
              : selectedIsBuiltin
                ? pick('该引擎未登录', 'Engine not logged in')
                : pick('该引擎未就绪', 'Engine unavailable')
            : isSimple
              ? pick('立即上岗', 'Start Working')
              : pick('创建', 'Create');

  const normalizedPreview = normalizeAgentProfile(profile);
  const profileIsEmpty = isProfileEmpty(profile);
  const previewStrengths = normalizedPreview?.strengths ?? [];
  const previewPromptCount = normalizedPreview?.examplePrompts?.length ?? 0;
  const previewSkillCount = Math.max(
    normalizedPreview?.skillRefs?.length ?? 0,
    normalizedPreview?.boundSkills?.length ?? 0,
  );

  return (
    <ModalShell open={open} wide onClose={creating ? () => {} : onClose}>
      <div className="flex flex-col items-center text-center">
        <AgentAvatar name={name.trim() || activeDefaultName || '?'} grad={existingCount} size={72} />
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">
          {isSimple ? pick('雇佣 AI 员工', 'Hire AI Employee') : pick('创建 Agent', 'Create Agent')}
        </h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          {isSimple
            ? pick(
                '雇佣一位长期记住分工与红线的 AI 员工，随时单聊派活或拉进群协作。',
                'Hire an AI employee who remembers duties and rules, ready for direct chat or group collaboration.',
              )
            : pick(
                '一个 Agent 就是一个长期对话，随时可拉进群或切引擎。',
                'Each Agent is a persistent conversation you can invite into groups or switch engines anytime.',
              )}
        </p>
      </div>

      {!isSimple && onOpenTalentStudio && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/75 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[var(--ink-2)]">
            <Sparkles size={13} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
            <span>
              {pick(
                '想用精选员工或喂资料现场创生？',
                'Want curated specialists or file-driven genesis?',
              )}
            </span>
          </span>
          <button
            type="button"
            data-testid="open-talent-studio-from-geek"
            onClick={onOpenTalentStudio}
            className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
          >
            <span>{pick('打开寻人桌面', 'Open Talent Studio')}</span>
            <ChevronRight size={13} />
          </button>
        </div>
      )}

      <div className="mt-5 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">
            {isSimple ? pick('姓名', 'Name') : pick('名字', 'Name')}
          </label>
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameTouched(e.target.value.trim().length > 0);
            }}
            placeholder={
              activeDefaultName
                ? pick(`例如：${activeDefaultName}`, `e.g. ${activeDefaultName}`)
                : isSimple
                  ? pick('输入员工姓名', 'Enter employee name')
                  : pick('输入 Agent 名字', 'Enter Agent name')
            }
            className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('角色预设', 'Role Preset')}</div>
          <div>
            <div className="mb-1.5 text-[11px] font-medium text-[var(--ink-3)]">
              {pick('泛办公', 'Office & General')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {officePresets.map((p) => {
                const selected = presetKey === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => handleSelectPreset(p.key)}
                    className={`h-9 rounded-full px-3.5 text-[13px] font-medium transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                      selected
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                        : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    {langKey === 'en' ? p.labelEn : p.labelZh}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-[11px] font-medium text-[var(--ink-3)]">
              {pick('研发与自定义', 'Engineering & Custom')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {engineeringPresets.map((p) => {
                const selected = presetKey === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => handleSelectPreset(p.key)}
                    className={`h-9 rounded-full px-3.5 text-[13px] font-medium transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                      selected
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                        : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    {langKey === 'en' ? p.labelEn : p.labelZh}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Collapsible Ability Profile Card */}
        <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/55 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Sparkles size={13.5} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
              <span className="text-xs font-semibold text-[var(--ink)]">
                {isSimple ? pick('员工简历与工作规程', 'Profile & Guidelines') : pick('能力名片', 'Ability Profile')}
              </span>
              {!profileIsEmpty && (
                <span className="truncate rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10">
                  {profileTouched ? pick('已自定义', 'Customized') : pick('已按角色预填', 'Preset filled')}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setProfileExpanded((v) => !v)}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-[11.5px] font-semibold text-[var(--accent)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:text-[#60a5fa] dark:ring-white/10"
            >
              <span>
                {profileExpanded
                  ? pick('收起', 'Collapse')
                  : profileIsEmpty
                    ? pick('填写名片', 'Add profile')
                    : pick('展开编辑', 'Customize')}
              </span>
              <ChevronDown size={13} className={`transition-transform ${profileExpanded ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {!profileExpanded ? (
            profileIsEmpty ? (
              <p className="mt-2 text-xs leading-relaxed text-[var(--ink-3)]">
                {pick(
                  '选填：补充简介、擅长标签与示例指令，方便区分职责并一键开聊。',
                  'Optional: add a summary, strengths, and starter prompts to clarify responsibilities.',
                )}
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {normalizedPreview?.summary && (
                  <p className="line-clamp-2 text-xs leading-relaxed text-[var(--ink-2)]">
                    {normalizedPreview.summary}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                  {previewStrengths.slice(0, 3).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)] ring-1 ring-black/6 dark:ring-white/10"
                    >
                      {tag}
                    </span>
                  ))}
                  {previewStrengths.length > 3 && (
                    <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
                      +{previewStrengths.length - 3}
                    </span>
                  )}
                  {previewPromptCount > 0 && (
                    <span>
                      · {pick(`${previewPromptCount} 条示例指令`, `${previewPromptCount} starter prompts`)}
                    </span>
                  )}
                  {previewSkillCount > 0 && (
                    <span>
                      · {isSimple ? pick(`${previewSkillCount} 项专业技能`, `${previewSkillCount} skills`) : pick(`${previewSkillCount} 个 Skill`, `${previewSkillCount} skills`)}
                    </span>
                  )}
                </div>
              </div>
            )
          ) : (
            <div className="mt-3 border-t border-[var(--sep)] pt-3">
              <AgentProfileEditor
                value={profile}
                onChange={(next) => {
                  setProfile(next);
                  setProfileTouched(true);
                }}
                skills={skills}
                uiMode={uiMode}
                surfaceTone="modal"
                onResetPreset={
                  profileTouched && activePreset.key !== 'custom'
                    ? () => {
                        setProfile(presetSeed(activePreset.key));
                        setProfileTouched(false);
                      }
                    : undefined
                }
                resetPresetLabel={
                  profileTouched && activePreset.key !== 'custom'
                    ? pick(`按「${activeRoleLabel}」恢复默认`, `Reset to "${activeRoleLabel}" preset`)
                    : undefined
                }
              />
            </div>
          )}
        </div>

        {(!isSimple || realWorkspaces.length > 0) && (
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
              <span className="inline-flex items-center gap-1">
                {isSimple ? <Folder size={12} /> : <FolderGit2 size={12} />}
                {isSimple
                  ? pick('关联文件夹（可选）', 'Folder (optional)')
                  : pick('项目工作目录（可选）', 'Workspace Folder (optional)')}
              </span>
              <span className="font-normal text-[var(--ink-3)]">
                {pick('纯聊/写方案可不绑定', 'Optional for general chat')}
              </span>
            </div>
            <div className="mb-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setWorkspacePath('__general__')}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  workspacePath === '__general__' || !workspacePath
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                    : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                }`}
              >
                {pick('不绑定项目（通用）', 'General (Unbound)')}
              </button>
              {realWorkspaces.slice(0, 6).map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setWorkspacePath(w.rootPath)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    workspacePath === w.rootPath
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                      : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                  }`}
                >
                  {w.name}
                </button>
              ))}
            </div>
            {!isSimple && (
              <input
                value={workspacePath === '__general__' ? '' : workspacePath}
                onChange={(e) => setWorkspacePath(e.target.value)}
                placeholder={pick(
                  '留空则使用干净通用目录（~/.musedesk/general），或填写任意本机项目路径',
                  'Leave blank for general folder (~/.musedesk/general), or enter any local path',
                )}
                className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
              />
            )}
          </div>
        )}

        {isSimple ? (
          (!host || (!isConnecting && !probingEngines && (!hostOnline || !logged))) && (
            <div className="space-y-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] p-3.5 text-left">
              <div className="flex items-start gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                <span>
                  {!host
                    ? pick('请先接入你的电脑后再雇佣 AI 员工。', 'Connect your computer before hiring an AI employee.')
                    : !hostOnline
                      ? pick(
                          '你的电脑当前未在线，请先在电脑端启动连接后再雇佣 AI 员工。',
                          'Your computer is offline. Start MuseDesk on that machine before hiring an AI employee.',
                        )
                      : pick(
                          '这台电脑尚未就绪可用的 AI 服务，请先完成本机登录或配置可用引擎。',
                          'No AI service is ready on this computer yet. Sign in locally or configure an engine first.',
                        )}
                </span>
              </div>
              {onSwitchToGeek && (
                <button
                  type="button"
                  onClick={onSwitchToGeek}
                  className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--accent)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] dark:text-[#60a5fa] dark:ring-white/10"
                >
                  <Terminal size={12} />
                  <span>{pick('切换到极客模式查看配置指引', 'Switch to Geek mode for setup guide')}</span>
                </button>
              )}
            </div>
          )
        ) : (
        <div>
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
            <span>{pick('AI 引擎', 'AI Engine')}</span>
            <div className="flex items-center gap-2">
              {(isConnecting || probingEngines) && (
                <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)]">
                  <Loader2 size={12} className="animate-spin" />
                  {isConnecting
                    ? pick('正在连接主机…', 'Connecting to host…')
                    : pick('正在检测可用引擎…', 'Probing local engines…')}
                </span>
              )}
              {onOpenEngines && customEngines.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenEngines}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] transition hover:bg-[var(--fill-strong)] dark:text-[#60a5fa]"
                >
                  <Plug size={11} />
                  <span>{pick('管理引擎', 'Manage Engines')}</span>
                </button>
              )}
            </div>
          </div>
          {customEngines.length > 0 && (
            <div className="mb-1 text-[11px] font-medium text-[var(--ink-3)]">
              {pick('内置终端', 'Built-in CLIs')}
            </div>
          )}
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--fill)] p-1">
            {BUILTIN_ENGINES.map((e) => {
              const eLogged = isEngineReady(host, e);
              return (
                <button
                  key={e}
                  type="button"
                  onClick={() => {
                    setEngine(e);
                    setEngineTouched(true);
                  }}
                  className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition ${
                    engine === e ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${eLogged ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                  {e}
                </button>
              );
            })}
          </div>
          {apiEngines.length > 0 && (
            <div className="mt-2.5">
              <div className="mb-1 text-[11px] font-medium text-[var(--ink-3)]">
                {pick('兼容 API', 'Compatible APIs')}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {apiEngines.map((ce) => {
                  const uiKey = toUIEngineKey(ce.engine);
                  const ready = isEngineReady(host, ce.engine);
                  const active = engine === uiKey;
                  return (
                    <button
                      key={ce.engine}
                      type="button"
                      onClick={() => {
                        setEngine(uiKey);
                        setEngineTouched(true);
                      }}
                      className={`flex flex-col items-start rounded-xl px-3 py-2 text-left transition ${
                        active
                          ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]'
                          : 'bg-[var(--fill-2)] hover:bg-[var(--fill)]'
                      }`}
                    >
                      <div className="flex w-full items-center gap-1.5">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                        <span className="truncate text-xs font-semibold text-[var(--ink)]">
                          {ce.displayName || uiKey}
                        </span>
                      </div>
                      <span className="mt-0.5 w-full truncate font-mono text-[10.5px] text-[var(--ink-2)]">
                        {ce.model || ce.accountLabel || ce.engine}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {pluginCliEngines.length > 0 && (
            <div data-testid="create-agent-plugin-cli-group" className="mt-2.5">
              <div className="mb-1 text-[11px] font-medium text-[var(--ink-3)]">
                {pick('本机插件 CLI', 'Plugin CLIs')}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {pluginCliEngines.map((ce) => {
                  const uiKey = toUIEngineKey(ce.engine);
                  const ready = isEngineReady(host, ce.engine);
                  const active = engine === uiKey;
                  return (
                    <button
                      key={ce.engine}
                      type="button"
                      onClick={() => {
                        setEngine(uiKey);
                        setEngineTouched(true);
                      }}
                      className={`flex flex-col items-start rounded-xl px-3 py-2 text-left transition ${
                        active
                          ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]'
                          : 'bg-[var(--fill-2)] hover:bg-[var(--fill)]'
                      }`}
                    >
                      <div className="flex w-full items-center gap-1.5">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">
                          {ce.displayName || uiKey}
                        </span>
                        <span className="shrink-0 rounded-full bg-teal-500/14 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]">
                          {pick('本机 CLI', 'CLI')}
                        </span>
                      </div>
                      <span className="mt-0.5 w-full truncate font-mono text-[10.5px] text-[var(--ink-2)]">
                        {ce.command || ce.accountLabel || ce.engine}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {!host ? (
            <p className="mt-2 text-xs text-red-500">{pick('请先接入主机。', 'Please connect a host first.')}</p>
          ) : isConnecting ? (
            <p className="mt-2 text-xs text-[var(--ink-2)]">
              {pick(`正在建立与 ${host.name} 的加密通道，请稍候…`, `Connecting securely to ${host.name}…`)}
            </p>
          ) : probingEngines ? (
            <p className="mt-2 text-xs text-[var(--ink-2)]">
              {pick(`正在实时检测 ${host.name} 上三个终端的登录状态…`, `Detecting local CLI logins on ${host.name}…`)}
            </p>
          ) : !hostOnline ? (
            <p className="mt-2 text-xs text-red-500">
              {pick(`${host.name} 当前离线，请先在本机启动 musedesk-node start。`, `${host.name} is offline. Run musedesk-node start on that machine.`)}
            </p>
          ) : logged ? (
            <p className="mt-2 text-xs text-[var(--ink-2)]">
              {selectedIsBuiltin
                ? pick(
                    `运行在 ${host.name}，使用本机已登录的 ${selectedDisplayName}。`,
                    `Runs on ${host.name} using your local ${selectedDisplayName} login.`,
                  )
                : isPluginCliEngine(selectedEngineInfo)
                  ? pick(
                      `运行在 ${host.name}，调用本机命令行「${selectedEngineInfo?.command || selectedDisplayName}」在工作区执行，自动共享三层记忆、能力名片与群聊接力。`,
                      `Runs "${selectedEngineInfo?.command || selectedDisplayName}" locally in the workspace on ${host.name}, sharing 3-layer memory, ability profiles, and group handoff.`,
                    )
                  : selectedEngineInfo?.capabilities?.supportsTools === false
                    ? pick(
                        `运行在 ${host.name}，使用本机配置的 ${selectedDisplayName}${selectedEngineInfo?.model ? `（${selectedEngineInfo.model}）` : ''}，当前已关闭工作区工具，仅用于流式对话与三层记忆。`,
                        `Runs on ${host.name} via local ${selectedDisplayName}${selectedEngineInfo?.model ? ` (${selectedEngineInfo.model})` : ''}. Workspace tools are turned off for this engine (chat and 3-layer memory only).`,
                      )
                    : pick(
                        `运行在 ${host.name}，使用本机配置的 ${selectedDisplayName}${selectedEngineInfo?.model ? `（${selectedEngineInfo.model}）` : ''}，支持工作区文件读写、Skill 按需加载、三层记忆与受控命令执行。`,
                        `Runs on ${host.name} via local ${selectedDisplayName}${selectedEngineInfo?.model ? ` (${selectedEngineInfo.model})` : ''}, supporting workspace file tools, on-demand skills, 3-layer memory, and controlled commands.`,
                      )}
            </p>
          ) : !selectedIsBuiltin ? (
            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-3 text-left text-xs text-amber-800 dark:text-amber-300">
              <span>
                {pick(
                  `「${selectedDisplayName}」当前已停用、未找到本机命令或缺少环境变量，请先在引擎管理中检查。`,
                  `"${selectedDisplayName}" is disabled, missing its command, or missing an env var. Check engine settings first.`,
                )}
              </span>
              {onOpenEngines && (
                <button
                  type="button"
                  onClick={onOpenEngines}
                  className="shrink-0 rounded-full bg-[var(--surface-solid)] px-3 py-1 font-semibold text-[var(--accent)] ring-1 ring-black/6 dark:text-[#60a5fa] dark:ring-white/10"
                >
                  {pick('管理引擎', 'Manage')}
                </button>
              )}
            </div>
          ) : (
            (() => {
              const noneLogged = getFirstReadyEngine(host) === null;
              const installCmd =
                engine === 'Claude'
                  ? 'npm install -g @anthropic-ai/claude-code'
                  : engine === 'Codex'
                    ? 'npm install -g @openai/codex'
                    : 'brew install --cask antigravity';
              const loginCmd =
                engine === 'Claude' ? 'claude login' : engine === 'Codex' ? 'codex login' : 'agy auth login';
              const copyCmd = (cmd: string) => {
                navigator.clipboard?.writeText(cmd).catch(() => {});
                setCopiedCmd(cmd);
                window.setTimeout(() => setCopiedCmd(''), 1600);
              };
              return (
                <div className="mt-2.5 space-y-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-3.5 text-left">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                      <Terminal size={13} className="shrink-0" />
                      <span>
                        {noneLogged
                          ? pick(`${host.name} 尚未登录任何 AI 终端`, `No AI CLI logged in on ${host.name} yet`)
                          : pick(`${ENGINE_FULL[engine]} 尚未在 ${host.name} 登录`, `${ENGINE_FULL[engine]} is not logged in on ${host.name}`)}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                    {noneLogged
                      ? pick(
                          'MuseDesk 直接复用你本机的 AI 终端登录态（绝不代存 API Key）。请在目标电脑终端完成任一引擎登录，再点下方重新检测：',
                          'MuseDesk reuses your local CLI login (never stores your keys). Sign in to any CLI on that machine, then click Re-check below:',
                        )
                      : pick(
                          '你可以直接切到上方带绿点的已登录引擎，或在目标电脑终端执行下方命令登录：',
                          'Switch to a green-dot engine above, or sign in on that machine with:',
                        )}
                  </p>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-[#12141c] px-3 py-2 text-[11.5px] text-zinc-100">
                      <div className="min-w-0 flex-1 truncate font-mono">
                        <span className="mr-1.5 text-zinc-400">1. {pick('如未安装', 'Install')}:</span>
                        {installCmd}
                      </div>
                      <button
                        type="button"
                        onClick={() => copyCmd(installCmd)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] font-semibold text-zinc-200 hover:bg-white/20"
                      >
                        {copiedCmd === installCmd ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
                        {copiedCmd === installCmd ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-[#12141c] px-3 py-2 text-[11.5px] text-zinc-100">
                      <div className="min-w-0 flex-1 truncate font-mono">
                        <span className="mr-1.5 text-emerald-400">2. {pick('登录授权', 'Login')}:</span>
                        {loginCmd}
                      </div>
                      <button
                        type="button"
                        onClick={() => copyCmd(loginCmd)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300 hover:bg-emerald-500/30"
                      >
                        {copiedCmd === loginCmd ? <Check size={10} /> : <Copy size={10} />}
                        {copiedCmd === loginCmd ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {onRefreshEngines && (
                      <button
                        type="button"
                        onClick={() => onRefreshEngines()}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--surface-solid)] text-xs font-semibold text-[var(--accent)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] dark:text-[#60a5fa] dark:ring-white/10"
                      >
                        <RefreshCw size={12} className={probingEngines ? 'animate-spin' : ''} />
                        {pick('我已登录，立即重新检测状态', 'I’ve logged in — Re-check now')}
                      </button>
                    )}
                    {onOpenEngines && (
                      <button
                        type="button"
                        onClick={onOpenEngines}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 dark:text-[#60a5fa]"
                      >
                        <Plug size={12} />
                        <span>{pick('或添加兼容 API / 本机插件 CLI', 'Or add a compatible API or local plugin CLI')}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })()
          )}
        </div>
        )}
      </div>

      <div className="mt-6 flex gap-2.5">
        <button
          type="button"
          disabled={creating}
          onClick={onClose}
          className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold transition hover:bg-[var(--fill-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-45"
        >
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={!canCreate}
          onClick={() => {
            const finalRole = langKey === 'en' ? activePreset.labelEn : activePreset.labelZh;
            const finalName = name.trim() || activeDefaultName || `${finalRole}${existingCount + 1}`;
            const finalProfile = normalizeAgentProfile(profile);
            const ok = onCreate(finalName, finalRole, resolvedEngine, workspacePath.trim() || undefined, finalProfile);
            if (ok === true) {
              setSubmitted(true);
            } else if (ok === undefined) {
              onClose();
            }
          }}
          className="inline-flex h-10.5 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-sm font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
        >
          {(creating || isConnecting || probingEngines) && <Loader2 size={15} className="animate-spin" />}
          {buttonLabel}
        </button>
      </div>
    </ModalShell>
  );
}

const MAX_CUSTOM_WORKFLOW_STEPS = 5;

export function CreateGroupModal({
  open,
  onClose,
  agents,
  host = null,
  wsStatus = 'connected',
  creating = false,
  createError = null,
  onClearCreateError,
  uiMode = 'geek',
  onOpenEngines,
  onOpenTalentStudio,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  agents: Agent[];
  host?: Host | null;
  wsStatus?: WsConnectionStatus;
  creating?: boolean;
  createError?: string | null;
  onClearCreateError?: () => void;
  uiMode?: UIMode;
  onOpenEngines?: () => void;
  onOpenTalentStudio?: () => void;
  onCreate: (
    name: string,
    memberRawIds: string[],
    leadRawId: string,
    workflow?: GroupWorkflowCreateInput,
    autoHirePresets?: WorkflowAutoHirePreset[],
  ) => boolean | void;
}) {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const isSimple = uiMode === 'simple';

  const [groupMode, setGroupMode] = useState<'automated' | 'free'>(isSimple ? 'automated' : 'free');
  const [sourceTab, setSourceTab] = useState<'template' | 'custom'>('template');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(WORKFLOW_TEMPLATES[0].templateId);
  const [gateMode, setGateMode] = useState<WorkflowGateMode>('checkpoint');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [customSteps, setCustomSteps] = useState<Array<{ agentRawId: string; title: string; edited?: boolean }>>([]);
  const [reviewStepIdx, setReviewStepIdx] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const clearErrors = () => {
    setErr('');
    onClearCreateError?.();
  };

  useEffect(() => {
    if (open) {
      setGroupMode(isSimple ? 'automated' : 'free');
      setSourceTab('template');
      setSelectedTemplateId(WORKFLOW_TEMPLATES[0].templateId);
      setGateMode('checkpoint');
      setName('');
      setPicked([]);
      setCustomSteps([]);
      setReviewStepIdx(null);
      setErr('');
      setSubmitted(false);
      onClearCreateError?.();
    }
  }, [open, isSimple, onClearCreateError]);

  useEffect(() => {
    if (createError && submitted) {
      setSubmitted(false);
    }
  }, [createError, submitted]);

  useEffect(() => {
    if (submitted && !creating && !createError && open) {
      setSubmitted(false);
      onClose();
    }
  }, [submitted, creating, createError, open, onClose]);

  const toggleFreeMember = (rawId: string) => {
    clearErrors();
    setPicked((prev) => (prev.includes(rawId) ? prev.filter((x) => x !== rawId) : [...prev, rawId]));
  };

  const toggleCustomWorkflowMember = (rawId: string) => {
    clearErrors();
    setCustomSteps((prev) => {
      const exists = prev.some((s) => s.agentRawId === rawId);
      let next: Array<{ agentRawId: string; title: string; edited?: boolean }>;
      if (exists) {
        next = prev.filter((s) => s.agentRawId !== rawId);
      } else {
        if (prev.length >= MAX_CUSTOM_WORKFLOW_STEPS) return prev;
        next = [...prev, { agentRawId: rawId, title: '', edited: false }];
      }
      const total = next.length;
      const renamed = next.map((s, idx) => ({
        agentRawId: s.agentRawId,
        edited: s.edited,
        title: s.edited && s.title.trim() ? s.title : defaultCustomStepTitle(idx, Math.max(total, 2), locale),
      }));
      setReviewStepIdx((cur) => (cur !== null && cur >= 1 && cur < renamed.length ? cur : null));
      return renamed;
    });
  };

  const moveCustomStep = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= customSteps.length) return;
    clearErrors();
    setCustomSteps((prev) => {
      const next = [...prev];
      const tmp = next[idx];
      next[idx] = next[target];
      next[target] = tmp;
      return next;
    });
    setReviewStepIdx((cur) => {
      if (cur === null) return null;
      if (cur === idx) return target >= 1 ? target : null;
      if (cur === target) return idx >= 1 ? idx : null;
      return cur;
    });
  };

  const selectedTemplate =
    WORKFLOW_TEMPLATES.find((t) => t.templateId === selectedTemplateId) || WORKFLOW_TEMPLATES[0];
  const lineup = resolveTemplateLineup(selectedTemplate, agents, locale);
  const hasReadyEngine = Boolean(getFirstReadyEngine(host));
  const missingAutoHireBlocked =
    groupMode === 'automated' &&
    sourceTab === 'template' &&
    lineup.missingPresets.length > 0 &&
    !hasReadyEngine;

  const hasReviewStepInCurrent =
    sourceTab === 'template'
      ? selectedTemplate.steps.some((s) => s.isReviewStep)
      : reviewStepIdx !== null && reviewStepIdx >= 1 && reviewStepIdx < customSteps.length;
  const activeStepCount =
    sourceTab === 'template' ? selectedTemplate.steps.length : Math.max(customSteps.length, 2);

  const canCreateFree = picked.length >= 2 && wsStatus === 'connected' && !creating;
  const canCreateAutomated =
    wsStatus === 'connected' &&
    !creating &&
    !missingAutoHireBlocked &&
    (sourceTab === 'template' ? true : customSteps.length >= 2 && customSteps.length <= MAX_CUSTOM_WORKFLOW_STEPS);

  const agentByRawId = new Map(agents.map((a) => [a.rawId, a]));

  const handleSubmitAutomated = () => {
    if (!canCreateAutomated) return;
    clearErrors();
    if (sourceTab === 'template') {
      const finalName = name.trim() || (isZh ? selectedTemplate.nameZh : selectedTemplate.nameEn);
      const workflow: GroupWorkflowCreateInput = {
        templateId: selectedTemplate.templateId,
        gateMode,
        maxBounces: selectedTemplate.maxBounces,
        steps: lineup.resolvedSteps.map((rs) => ({
          stepId: rs.step.stepId,
          title: rs.title,
          ...(rs.agent ? { agentId: rs.agent.rawId } : {}),
          presetId: rs.step.presetId,
          isReviewStep: rs.step.isReviewStep,
          ...(rs.step.rejectTargetStepIndex !== undefined
            ? { rejectTargetStepIndex: rs.step.rejectTargetStepIndex }
            : {}),
        })),
      };
      const memberRawIds = lineup.resolvedSteps
        .map((rs) => rs.agent?.rawId)
        .filter((id): id is string => Boolean(id));
      const ok = onCreate(finalName, memberRawIds, memberRawIds[0] || '', workflow, lineup.missingPresets);
      if (ok === true) setSubmitted(true);
      else if (ok === undefined) onClose();
      return;
    }

    if (customSteps.length < 2) {
      setErr(pick('自选排班至少需要选择 2 位成员', 'Select at least 2 members for a custom workflow'));
      return;
    }
    const memberRawIds = customSteps.map((s) => s.agentRawId);
    const defaultName = customSteps
      .map((s) => agentByRawId.get(s.agentRawId)?.name)
      .filter(Boolean)
      .join('·');
    const finalName = name.trim() || (defaultName ? `${defaultName}${pick('项目组', ' Squad')}` : pick('项目协作组', 'Project Squad'));
    const workflow: GroupWorkflowCreateInput = {
      templateId: 'custom',
      gateMode,
      maxBounces: 2,
      steps: customSteps.map((s, idx) => {
        const isRev = reviewStepIdx === idx && idx >= 1;
        return {
          stepId: `custom_step_${idx + 1}`,
          title: s.title.trim() || defaultCustomStepTitle(idx, customSteps.length, locale),
          agentId: s.agentRawId,
          isReviewStep: isRev,
          ...(isRev ? { rejectTargetStepIndex: idx - 1 } : {}),
        };
      }),
    };
    const ok = onCreate(finalName, memberRawIds, memberRawIds[0], workflow);
    if (ok === true) setSubmitted(true);
    else if (ok === undefined) onClose();
  };

  return (
    <ModalShell open={open} onClose={onClose} wide={groupMode === 'automated'}>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          {groupMode === 'automated' ? <Layers size={24} /> : <Users size={24} />}
        </span>
        <h2 className="mt-2.5 text-[20px] font-bold tracking-tight">
          {groupMode === 'automated' ? pick('发起项目群', 'New Group') : pick('发起群聊', 'New Group Chat')}
        </h2>
        <p className="mt-1 text-[13px] text-[var(--ink-2)]">
          {groupMode === 'automated'
            ? pick(
                '选一套现成短流程，或排班你的 AI 员工，发一句话自动协作交成品。',
                'Pick a short workflow template or order your AI employees to collaborate from one prompt.',
              )
            : isSimple
              ? pick('拉几位成员进群，共享资料与对话记录，自由协作推进。', 'Bring team members together to share context and collaborate.')
              : pick('群里成员共用同一个项目目录和对话记录，可以互相接力推进。', 'Group members share the same workspace and conversation history to collaborate.')}
        </p>
      </div>

      {/* Apple Segmented Control: Automated Project Group vs Free Group Chat */}
      <div
        data-testid="group-mode-tabs"
        role="tablist"
        aria-label={pick('建群模式', 'Group mode')}
        className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-[var(--fill)] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={groupMode === 'automated'}
          data-testid="group-mode-automated"
          onClick={() => {
            setGroupMode('automated');
            clearErrors();
          }}
          className={`h-9 cursor-pointer rounded-full text-xs font-semibold transition ${
            groupMode === 'automated'
              ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
              : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          {pick('自动化项目群', 'Automated Project Group')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={groupMode === 'free'}
          data-testid="group-mode-free"
          onClick={() => {
            setGroupMode('free');
            clearErrors();
          }}
          className={`h-9 cursor-pointer rounded-full text-xs font-semibold transition ${
            groupMode === 'free'
              ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
              : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          {pick('自由协作群', 'Free Group Chat')}
        </button>
      </div>

      {groupMode === 'free' ? (
        <>
          <div className="mt-5 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{pick('群名', 'Group Name')}</label>
              <input
                value={name}
                onChange={(e) => {
                  clearErrors();
                  setName(e.target.value);
                }}
                placeholder={pick('例如：核心功能协同群', 'e.g. Launch Content Team')}
                className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
              />
            </div>

            <div>
              <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">{pick('选择成员', 'Select Members')}</div>
              <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
                {agents.length === 0 ? (
                  <div className="p-4 text-sm text-[var(--ink-3)]">
                    {isSimple
                      ? pick('当前电脑还没有团队成员，请先雇佣至少 2 位 AI 员工。', 'No team members yet. Hire at least 2 AI employees first.')
                      : pick('当前主机还没有 Agent，请先创建至少 2 个 Agent。', 'No Agents on this host yet. Create at least 2 Agents first.')}
                  </div>
                ) : (
                  agents.map((a) => {
                    const idx = picked.indexOf(a.rawId);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => toggleFreeMember(a.rawId)}
                        className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-[var(--fill)]"
                      >
                        <AgentAvatar name={a.name} grad={a.grad} size={34} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-sm font-semibold">
                            <span className="truncate">{a.name}</span>
                            {isSimple && <AIBadge />}
                            {idx === 0 && (
                              <span className="rounded-full bg-[var(--fill-strong)] px-2 py-0.5 text-[10.5px] font-semibold">
                                {pick('组长', 'Lead')}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[var(--ink-2)]">
                            {isSimple ? a.role : `${a.role} · ${a.engine}`}
                          </div>
                        </div>
                        <span
                          className={`inline-flex h-6 w-6 items-center justify-center rounded-full border transition ${
                            idx >= 0
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-white dark:bg-[#0068d6]'
                              : 'border-[var(--ink-3)]'
                          }`}
                        >
                          {idx >= 0 && <Check size={14} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              <p className="mt-2 text-xs text-[var(--ink-2)]">
                {pick('第一个选中的成员担任组长，负责拆解任务并分配给其他人。', 'The first selected member acts as lead to coordinate tasks.')}
              </p>
            </div>
          </div>

          {(createError || err) && (
            <div
              data-testid="create-group-error"
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-2xl border border-red-500/30 bg-[#fef2f2] px-3.5 py-2.5 text-left text-xs leading-relaxed text-[#991b1b] dark:border-red-500/30 dark:bg-[#2f1517] dark:text-[#fca5a5]"
            >
              <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">{createError || err}</span>
            </div>
          )}

          <div className="mt-5 flex gap-2.5">
            <button
              type="button"
              disabled={creating}
              onClick={onClose}
              className="h-10.5 flex-1 cursor-pointer rounded-full bg-[var(--fill)] text-sm font-semibold disabled:opacity-45"
            >
              {pick('取消', 'Cancel')}
            </button>
            <button
              type="button"
              disabled={!canCreateFree}
              onClick={() => {
                clearErrors();
                if (picked.length < 2) {
                  setErr(
                    isSimple
                      ? pick('至少选 2 位成员才能发起群聊', 'Select at least 2 members to create a group')
                      : pick('至少选 2 个 Agent 才能拉群', 'Select at least 2 Agents to create a group'),
                  );
                  return;
                }
                const ok = onCreate(name.trim(), picked, picked[0]);
                if (ok === true) setSubmitted(true);
                else if (ok === undefined) onClose();
              }}
              className="inline-flex h-10.5 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
            >
              {creating && <Loader2 size={15} className="animate-spin" />}
              {creating
                ? pick('创建中…', 'Creating…')
                : wsStatus !== 'connected'
                  ? isSimple
                    ? pick('连接电脑中…', 'Connecting…')
                    : pick('连接主机中…', 'Connecting…')
                  : picked.length < 2
                    ? pick('至少选 2 位成员', 'Select 2+ members')
                    : pick('创建群聊', 'Create Group')}
            </button>
          </div>
        </>
      ) : (
        <div className="mt-4 space-y-4">
          {/* Source sub-tabs: Templates vs Custom Lineup */}
          <div className="flex flex-wrap items-center gap-2" role="tablist">
            <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('组队方式：', 'Setup:')}</span>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'template'}
              data-testid="workflow-source-template"
              onClick={() => {
                setSourceTab('template');
                clearErrors();
              }}
              className={`h-8 cursor-pointer rounded-full px-3 text-xs font-semibold transition ${
                sourceTab === 'template'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/30 dark:text-[#60a5fa]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {pick('成品短流程 3', 'Workflow Templates (3)')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'custom'}
              data-testid="workflow-source-custom"
              onClick={() => {
                setSourceTab('custom');
                clearErrors();
              }}
              className={`h-8 cursor-pointer rounded-full px-3 text-xs font-semibold transition ${
                sourceTab === 'custom'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/30 dark:text-[#60a5fa]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {pick('自选员工排班', 'Custom Lineup')}
            </button>
          </div>

          {sourceTab === 'template' ? (
            <div className="space-y-2.5">
              {WORKFLOW_TEMPLATES.map((tpl) => {
                const active = tpl.templateId === selectedTemplateId;
                const tplLineup = resolveTemplateLineup(tpl, agents, locale);
                return (
                  <button
                    key={tpl.templateId}
                    type="button"
                    data-testid={`workflow-template-card-${tpl.templateId}`}
                    onClick={() => {
                      clearErrors();
                      setSelectedTemplateId(tpl.templateId);
                    }}
                    className={`w-full cursor-pointer rounded-2xl border p-3.5 text-left transition ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/45 ring-1 ring-[var(--accent)]/25'
                        : 'border-[var(--sep)] bg-[var(--fill-2)]/60 hover:bg-[var(--fill-2)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            active ? 'border-[var(--accent)] bg-[var(--accent)] dark:bg-[#0068d6]' : 'border-[var(--ink-3)]'
                          }`}
                        >
                          {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </span>
                        <span className="text-[14px] font-bold text-[var(--ink)]">
                          {isZh ? tpl.nameZh : tpl.nameEn}
                        </span>
                      </div>
                      <span className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] ring-1 ring-[var(--sep)]">
                        {isZh ? tpl.badgeZh : tpl.badgeEn}
                      </span>
                    </div>
                    <p className="mt-1 pl-6 text-[12px] text-[var(--ink-2)]">
                      {isZh ? tpl.descZh : tpl.descEn}
                    </p>

                    {/* Step preview chips */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-0 sm:pl-6">
                      {tplLineup.resolvedSteps.map((rs, sIdx) => (
                        <div key={rs.step.stepId} className="flex items-center gap-1">
                          <span
                            title={rs.needsAutoHire ? pick('建群时自动入职', 'Will join automatically') : rs.displayRole}
                            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              rs.needsAutoHire
                                ? 'border border-dashed border-[var(--accent)]/50 bg-[var(--surface-solid)] text-[var(--ink)]'
                                : 'bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-[var(--sep)]'
                            }`}
                          >
                            <AgentAvatar name={rs.displayName} grad={rs.grad} size={18} />
                            <span>
                              {sIdx + 1} {rs.displayName}·{rs.shortTitle}
                            </span>
                            {rs.step.isReviewStep && (
                              <span className="rounded bg-[#fef3c7] px-1 text-[10px] font-semibold text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
                                {pick('质检', 'Review')}
                              </span>
                            )}
                            {rs.needsAutoHire && (
                              <span className="rounded bg-[var(--accent-soft)] px-1 text-[10px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                                {pick('新', 'New')}
                              </span>
                            )}
                          </span>
                          {sIdx < tplLineup.resolvedSteps.length - 1 && (
                            <ChevronRight size={12} className="text-[var(--ink-3)]" />
                          )}
                        </div>
                      ))}
                    </div>

                    {active && (
                      <div
                        data-testid="workflow-auto-hire-hint"
                        className={`mt-2.5 ml-6 rounded-xl px-3 py-2 text-[11.5px] font-medium ${
                          tplLineup.missingPresets.length > 0
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] dark:text-[#60a5fa]'
                            : 'bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-300'
                        }`}
                      >
                        {tplLineup.missingPresets.length > 0
                          ? pick(
                              `建群时将自动入职 ${tplLineup.missingPresets.length} 位官方精选 AI 员工（${tplLineup.missingNames.join('、')}），无需先手动雇佣`,
                              `${tplLineup.missingPresets.length} curated AI employees (${tplLineup.missingNames.join(', ')}) will join automatically—no manual hiring needed`,
                            )
                          : pick(
                              '所需成员均已在团队中，建群即可派活',
                              'All members are already on your team and ready to start',
                            )}
                      </div>
                    )}
                  </button>
                );
              })}

              {missingAutoHireBlocked && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-[#fef3c7] px-3.5 py-2.5 text-xs text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]"
                >
                  <span>
                    {pick(
                      '需要至少 1 个就绪的 AI 模型引擎才能自动入职精选员工',
                      'At least one ready AI engine is required to auto-hire curated employees',
                    )}
                  </span>
                  {onOpenEngines && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenEngines();
                      }}
                      className="cursor-pointer rounded-full bg-[var(--surface-solid)] px-3 py-1 text-[11.5px] font-semibold text-[var(--ink)] shadow-xs"
                    >
                      {pick('去配置引擎', 'Configure Engine')}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : agents.length < 2 ? (
            <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-5 text-center">
              <p className="text-sm font-semibold text-[var(--ink)]">
                {pick(
                  `当前电脑仅有 ${agents.length} 位成员，自选排班至少需要 2 位 AI 员工`,
                  `You currently have ${agents.length} member(s). Custom lineup requires at least 2 AI employees.`,
                )}
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {onOpenTalentStudio && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTalentStudio();
                    }}
                    className="h-9 cursor-pointer rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white dark:bg-[#0068d6]"
                  >
                    {pick('去雇佣 AI 员工', 'Hire AI Employees')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSourceTab('template')}
                  className="h-9 cursor-pointer rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-xs font-semibold text-[var(--ink)]"
                >
                  {pick('改用成品短流程', 'Use a Template Instead')}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
                  <span>{pick('按先后顺序挑选 2～5 位成员', 'Pick 2–5 members in execution order')}</span>
                  <span>
                    {pick(
                      `已选 ${customSteps.length}/${MAX_CUSTOM_WORKFLOW_STEPS} 位（最多 ${MAX_CUSTOM_WORKFLOW_STEPS} 步）`,
                      `${customSteps.length}/${MAX_CUSTOM_WORKFLOW_STEPS} selected (max ${MAX_CUSTOM_WORKFLOW_STEPS} steps)`,
                    )}
                  </span>
                </div>
                <div className="max-h-44 divide-y divide-[var(--sep)] overflow-y-auto rounded-2xl bg-[var(--fill-2)]">
                  {agents.map((a) => {
                    const orderIdx = customSteps.findIndex((s) => s.agentRawId === a.rawId);
                    const disabled = orderIdx < 0 && customSteps.length >= MAX_CUSTOM_WORKFLOW_STEPS;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleCustomWorkflowMember(a.rawId)}
                        className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition hover:bg-[var(--fill)] ${
                          disabled ? 'cursor-not-allowed opacity-45' : ''
                        }`}
                      >
                        <AgentAvatar name={a.name} grad={a.grad} size={32} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-sm font-semibold">
                            <span className="truncate">{a.name}</span>
                            {isSimple && <AIBadge />}
                          </div>
                          <div className="truncate text-xs text-[var(--ink-2)]">{a.role}</div>
                        </div>
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold transition ${
                            orderIdx >= 0
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-white dark:bg-[#0068d6]'
                              : 'border-[var(--ink-3)] text-transparent'
                          }`}
                        >
                          {orderIdx >= 0 ? orderIdx + 1 : '·'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {customSteps.length >= 2 && (
                <div data-testid="workflow-custom-steps" className="max-h-64 space-y-2 overflow-y-auto pr-0.5">
                  <div className="text-xs font-semibold text-[var(--ink-2)]">
                    {pick('排班顺序与质检设定', 'Step Order & Review Gate')}
                  </div>
                  {customSteps.map((st, idx) => {
                    const owner = agentByRawId.get(st.agentRawId);
                    const isReview = reviewStepIdx === idx;
                    return (
                      <div
                        key={st.agentRawId}
                        className="rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-bold text-[var(--accent)] dark:text-[#60a5fa]">
                            {idx + 1}
                          </span>
                          <AgentAvatar name={owner?.name || '?'} grad={owner?.grad ?? idx} size={26} />
                          <span className="max-w-[76px] shrink-0 truncate text-xs font-semibold text-[var(--ink)]">
                            {owner?.name}
                          </span>
                          <input
                            type="text"
                            maxLength={20}
                            value={st.title}
                            onChange={(e) => {
                              clearErrors();
                              const val = e.target.value;
                              setCustomSteps((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, title: val, edited: true } : item)),
                              );
                            }}
                            className="h-8 min-w-0 flex-1 rounded-lg bg-[var(--fill-2)] px-2.5 text-xs text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent)]"
                          />
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              data-testid={`workflow-step-up-${idx}`}
                              disabled={idx === 0}
                              title={pick('上移', 'Move up')}
                              aria-label={pick('上移', 'Move up')}
                              onClick={() => moveCustomStep(idx, -1)}
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              type="button"
                              data-testid={`workflow-step-down-${idx}`}
                              disabled={idx === customSteps.length - 1}
                              title={pick('下移', 'Move down')}
                              aria-label={pick('下移', 'Move down')}
                              onClick={() => moveCustomStep(idx, 1)}
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <ArrowDown size={14} />
                            </button>
                          </div>
                        </div>

                        {idx >= 1 && (
                          <div className="mt-2 flex justify-end">
                            <button
                              type="button"
                              data-testid={`workflow-step-review-toggle-${idx}`}
                              onClick={() => {
                                clearErrors();
                                setReviewStepIdx((cur) => (cur === idx ? null : idx));
                              }}
                              className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                                isReview
                                  ? 'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/35 dark:bg-[#2e2412] dark:text-[#fcd34d]'
                                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                              }`}
                            >
                              <ShieldCheck size={12} />
                              <span>
                                {isReview
                                  ? pick(`质检把关 · 不通过可打回第 ${idx} 步`, `Review gate · can send back to Step ${idx}`)
                                  : pick('设为质检把关步', 'Mark as Review Step')}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Optional group name */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">
              {pick('群名（可选，留空默认使用模板名）', 'Group Name (optional)')}
            </label>
            <input
              value={name}
              onChange={(e) => {
                clearErrors();
                setName(e.target.value);
              }}
              placeholder={
                sourceTab === 'template'
                  ? isZh
                    ? selectedTemplate.nameZh
                    : selectedTemplate.nameEn
                  : pick('例如：季度汇报交付组', 'e.g. Q3 Delivery Squad')
              }
              className="h-10.5 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>

          {/* Control cadence selector (default: checkpoint) */}
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">
              {pick('控盘节奏', 'Approval Pace')}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                data-testid="workflow-gate-checkpoint"
                onClick={() => {
                  clearErrors();
                  setGateMode('checkpoint');
                }}
                className={`cursor-pointer rounded-2xl border p-3 text-left transition ${
                  gateMode === 'checkpoint'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50 ring-1 ring-[var(--accent)]/25'
                    : 'border-[var(--sep)] bg-[var(--fill-2)]/60 hover:bg-[var(--fill-2)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--ink)]">
                    <PauseCircle size={14} className="text-[var(--accent)]" />
                    {pick('关键节点等我拍板', 'Pause at Each Step')}
                  </span>
                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                    {pick('推荐', 'Recommended')}
                  </span>
                </div>
                <p className="mt-1 text-[11.5px] text-[var(--ink-2)]">
                  {pick('每步出成果后暂停等你确认，更稳更可控', 'Review each milestone before handoff')}
                </p>
              </button>

              <button
                type="button"
                data-testid="workflow-gate-auto"
                onClick={() => {
                  clearErrors();
                  setGateMode('auto');
                }}
                className={`cursor-pointer rounded-2xl border p-3 text-left transition ${
                  gateMode === 'auto'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50 ring-1 ring-[var(--accent)]/25'
                    : 'border-[var(--sep)] bg-[var(--fill-2)]/60 hover:bg-[var(--fill-2)]'
                }`}
              >
                <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--ink)]">
                  <Zap size={14} className="text-amber-600 dark:text-amber-400" />
                  {pick('全程自动跑完', 'Run Automatically')}
                </div>
                <p className="mt-1 text-[11.5px] text-[var(--ink-2)]">
                  {pick('一路自动交棒到终稿，仅质检超限时请你拍板', 'Hand off step-by-step to the final deliverable')}
                </p>
              </button>
            </div>
          </div>

          {/* Transparent cost & steer preview strip */}
          <div
            data-testid="workflow-cost-preview"
            className="rounded-xl bg-[var(--fill-2)]/80 px-3 py-2 text-[11.5px] text-[var(--ink-2)]"
          >
            {hasReviewStepInCurrent
              ? pick(
                  `共 ${activeStepCount} 步 · 质检最多自动打回 2 次 · 运行中随时发消息可插话纠偏`,
                  `${activeStepCount} steps · Up to 2 review revisions · Send a message anytime to steer`,
                )
              : pick(
                  `共 ${activeStepCount} 步 · 按顺序接力交付 · 运行中随时发消息可插话纠偏`,
                  `${activeStepCount} steps · Sequential handoff · Send a message anytime to steer`,
                )}
          </div>

          {/* Sticky bottom action bar (+ inline error alert always visible without scrolling) */}
          <div className="sticky bottom-0 space-y-2.5 border-t border-[var(--sep)] bg-[var(--surface-solid)] pt-3">
            {(createError || err) && (
              <div
                data-testid="create-group-error"
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-red-500/30 bg-[#fef2f2] px-3.5 py-2.5 text-left text-xs leading-relaxed text-[#991b1b] dark:border-red-500/30 dark:bg-[#2f1517] dark:text-[#fca5a5]"
              >
                <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words">{createError || err}</span>
              </div>
            )}
            <div className="flex gap-2.5">
              <button
                type="button"
                disabled={creating}
                onClick={onClose}
                className="h-10.5 flex-1 cursor-pointer rounded-full bg-[var(--fill)] text-sm font-semibold disabled:opacity-45"
              >
                {pick('取消', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={!canCreateAutomated}
                onClick={handleSubmitAutomated}
                className="inline-flex h-10.5 flex-[1.4] cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
              >
                {creating && <Loader2 size={15} className="animate-spin" />}
                {creating
                  ? pick('组建中…', 'Creating…')
                  : wsStatus !== 'connected'
                    ? pick('连接电脑中…', 'Connecting…')
                    : sourceTab === 'template' && lineup.missingPresets.length > 0
                      ? pick(
                          `组建项目群并入职 ${lineup.missingPresets.length} 人`,
                          `Create Group & Hire ${lineup.missingPresets.length}`,
                        )
                      : pick('组建项目群', 'Create Project Group')}
              </button>
            </div>
          </div>
        </div>
      )}
    </ModalShell>
  );
}

const SIMPLE_SKILL_CATEGORIES = [
  { key: 'all', zh: '全部', en: 'All' },
  { key: 'office', zh: '办公与决策', en: 'Office & Decisions' },
  { key: 'writing', zh: '写作与传播', en: 'Writing & Content' },
  { key: 'business', zh: '商务与协作', en: 'Business & Comms' },
  { key: 'efficiency', zh: '效率与整理', en: 'Productivity' },
  { key: 'engineering', zh: '研发与技术', en: 'Engineering' },
] as const;

function friendlySkillTitle(sk: Skill, isEn: boolean, isSimple: boolean): string {
  if (isEn) {
    return sk.displayNameEn || sk.displayName || (isSimple ? sk.name.replace(/[-_]+/g, ' ') : sk.name);
  }
  return sk.displayName || (isSimple ? sk.name.replace(/[-_]+/g, ' ') : sk.name);
}

export function SkillsModal({
  open,
  onClose,
  skills,
  uiMode = 'geek',
  onInstall,
  onToggle,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  skills: Skill[];
  uiMode?: UIMode;
  onInstall: (source: string) => Promise<boolean>;
  onToggle: (name: string, enabled: boolean) => Promise<void>;
  onDelete?: (name: string) => Promise<void>;
}) {
  const { pick, locale } = useT();
  const isSimple = uiMode === 'simple';
  const isEn = locale !== 'zh-CN';
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'official' | 'private'>('all');

  useEffect(() => {
    if (open) {
      setSearchQuery('');
      setCategoryFilter('all');
      setSourceFilter('all');
    }
  }, [open]);

  const handleInstall = async () => {
    if (!source.trim() || busy) return;
    setBusy(true);
    const ok = await onInstall(source.trim());
    setBusy(false);
    if (ok) setSource('');
  };

  const q = searchQuery.trim().toLowerCase();
  const filtered = skills.filter((s) => {
    const src = s.source === 'official' || s.source === 'agent' || s.source === 'private' ? s.source : 'private';
    if (isSimple) {
      if (categoryFilter !== 'all' && (s.category || '') !== categoryFilter) return false;
    } else if (sourceFilter !== 'all') {
      if (sourceFilter === 'official' && src !== 'official') return false;
      if (sourceFilter === 'private' && src !== 'private') return false;
    }
    if (!q) return true;
    const hay = `${s.name} ${s.displayName || ''} ${s.displayNameEn || ''} ${s.description || ''} ${s.descriptionEn || ''}`.toLowerCase();
    return hay.includes(q);
  });

  const officialList = filtered.filter((s) => s.source === 'official');
  const agentList = filtered.filter((s) => s.source === 'agent');
  const privateList = filtered.filter((s) => s.source !== 'official' && s.source !== 'agent');

  const renderSkillRow = (s: Skill, tier: 'official' | 'agent' | 'private') => {
    const isReadonly = Boolean(s.readonly) || tier === 'official';
    const title = friendlySkillTitle(s, isEn, isSimple);
    const desc = isEn ? s.descriptionEn || s.description : s.description;
    return (
      <div key={`${tier}:${s.name}`} className="flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{title}</span>
            {!isSimple && (
              <>
                <span className="truncate font-mono text-[11px] text-[var(--ink-3)]">{s.name}</span>
                <span className="shrink-0 rounded-full bg-[var(--surface-solid)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10">
                  {tier === 'official'
                    ? pick('官方内置', 'Official')
                    : tier === 'agent'
                      ? pick('专属', 'Exclusive')
                      : pick('本机私有', 'Local')}
                </span>
              </>
            )}
          </div>
          {desc && <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-[var(--ink-2)]">{desc}</div>}
        </div>
        {onDelete && !isReadonly && (
          <button
            type="button"
            onClick={() => void onDelete(s.name)}
            className="shrink-0 rounded-lg p-1.5 text-[var(--ink-3)] hover:bg-red-500/10 hover:text-red-500"
            title={pick('移除技能', 'Remove skill')}
            aria-label={pick(`移除技能 ${title}`, `Remove skill ${title}`)}
          >
            <Trash2 size={15} />
          </button>
        )}
        <button
          type="button"
          role="switch"
          aria-checked={s.enabled}
          aria-label={pick(`切换 ${title}`, `Toggle ${title}`)}
          onClick={() => void onToggle(s.name, !s.enabled)}
          className={`relative h-7.5 w-12.5 shrink-0 rounded-full transition-colors ${
            s.enabled ? 'bg-[#34c759]' : 'bg-[var(--fill-strong)]'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-6.5 w-6.5 rounded-full bg-white shadow transition-transform ${
              s.enabled ? 'translate-x-5' : ''
            }`}
          />
        </button>
      </div>
    );
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="skills-modal" data-ui-mode={uiMode}>
        <div className="flex flex-col items-center text-center">
          <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Layers size={26} />
          </span>
          <h2 className="mt-3 text-[21px] font-bold tracking-tight">
            {isSimple ? pick('专业技能库', 'Skills Library') : pick('全局技能中心', 'Global Skills Hub')}
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-2)]">
            {isSimple
              ? pick(
                  '官方精选专业技能已随本机助手就绪，开启后员工会自动按需调用。',
                  'Official curated skills are bundled with your local helper and load automatically when enabled.',
                )
              : pick(
                  '你只管安装一次，自动同步到 Claude Code、Codex 与 Antigravity，并通过本地 MCP 自动按需触发——无需手动输入斜杠命令。',
                  'Install once to sync across Claude Code, Codex, and Antigravity with automatic on-demand invocation via local MCP.',
                )}
          </p>
          {!isSimple && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <Check size={13} strokeWidth={2.6} />
              {pick('Agent 智能自动调用已开启', 'Automatic skill invocation enabled')}
            </div>
          )}
        </div>

        {!isSimple && (
          <div className="mt-5 flex gap-2">
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleInstall();
              }}
              placeholder={pick('GitHub 仓库，例如 obra/superpowers', 'GitHub repo, e.g. obra/superpowers')}
              className="h-11 min-w-0 flex-1 rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-[13px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleInstall()}
              className="h-11 shrink-0 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? pick('安装中…', 'Installing…') : pick('安装', 'Install')}
            </button>
          </div>
        )}

        {/* Search + Category/Source Filter */}
        <div className="mt-4 space-y-2.5">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isSimple ? pick('搜索专业技能…', 'Search skills…') : pick('搜索已安装技能…', 'Search installed skills…')}
              className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] pr-3 pl-8.5 text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>

          {isSimple ? (
            <div data-testid="skills-category-tabs" className="flex flex-wrap gap-1.5">
              {SIMPLE_SKILL_CATEGORIES.map((cat) => {
                const active = categoryFilter === cat.key;
                const count =
                  cat.key === 'all'
                    ? skills.length
                    : skills.filter((s) => (s.category || '') === cat.key).length;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    data-skill-category={cat.key}
                    onClick={() => setCategoryFilter(cat.key)}
                    className={`inline-flex h-7.5 items-center gap-1 rounded-full px-3 text-xs font-medium transition ${
                      active
                        ? 'bg-[var(--accent)] text-white shadow-xs'
                        : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <span>{pick(cat.zh, cat.en)}</span>
                    {cat.key === 'all' && <span className="opacity-80">({count})</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: 'all', zh: '全部', en: 'All' },
                  { key: 'official', zh: '官方内置', en: 'Official Built-in' },
                  { key: 'private', zh: '本机私有', en: 'Local Private' },
                ] as const
              ).map((tab) => {
                const active = sourceFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setSourceFilter(tab.key)}
                    className={`inline-flex h-7 items-center rounded-full px-3 text-xs font-medium transition ${
                      active
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    {pick(tab.zh, tab.en)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-4 space-y-4">
          {filtered.length === 0 ? (
            <div className="rounded-2xl bg-[var(--fill-2)] p-4 text-center text-sm text-[var(--ink-3)]">
              {skills.length === 0
                ? isSimple
                  ? pick('连接本机助手后，15 项官方精选专业技能会自动就绪。', 'Connect Local Helper to load 15 official curated skills automatically.')
                  : pick('还没有安装全局技能。在上方输入 GitHub 仓库地址即可安装并自动同步。', 'No skills yet. Enter a GitHub repo above to install and sync.')
                : pick('没有找到匹配的专业技能', 'No matching skills found')}
            </div>
          ) : (
            <>
              {officialList.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
                    <span>
                      {pick('官方精选', 'Official Curated')} ({officialList.length})
                    </span>
                    <span className="font-normal text-[var(--ink-3)]">{pick('内置只读', 'Built-in')}</span>
                  </div>
                  <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
                    {officialList.map((s) => renderSkillRow(s, 'official'))}
                  </div>
                </div>
              )}

              {agentList.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
                    <span>
                      {pick('专属技能', 'Employee Exclusive')} ({agentList.length})
                    </span>
                  </div>
                  <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
                    {agentList.map((s) => renderSkillRow(s, 'agent'))}
                  </div>
                </div>
              )}

              {privateList.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
                    <span>
                      {pick('本机私有', 'Local Private')} ({privateList.length})
                    </span>
                    <span className="font-normal text-[var(--ink-3)]">{pick('仅本机可见', 'Local only')}</span>
                  </div>
                  <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
                    {privateList.map((s) => renderSkillRow(s, 'private'))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="mt-6">
          <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
            {pick('完成', 'Done')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function AddHostWizardModal({
  open,
  onClose,
  existingHostIds,
  uiMode = 'geek',
  onPaired,
  onCreateAgent,
}: {
  open: boolean;
  onClose: () => void;
  existingHostIds: string[];
  uiMode?: UIMode;
  onPaired: (hostId: string) => Promise<void>;
  onCreateAgent: () => void;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [pair, setPair] = useState<PairCodeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [platform, setPlatform] = useState<InstallPlatform>(() => detectDefaultInstallPlatform());
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const [countdown, setCountdown] = useState('10:00');
  const [pairedName, setPairedName] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  const resetCopyState = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopied(false);
    setCopyFallback(false);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadCode = useCallback(async () => {
    setLoading(true);
    setError('');
    setPairedName('');
    resetCopyState();
    const r = await api.createPairCode();
    setLoading(false);
    if (!r.ok || !r.data.code) {
      setError(r.data.message || pickRef.current('获取配对码失败', 'Failed to generate pair code'));
      return;
    }
    setPair(r.data);
    setCountdown(fmtCountdown(r.data.expiresAt));
  }, [resetCopyState]);

  useEffect(() => {
    if (open) {
      setPlatform(detectDefaultInstallPlatform());
      resetCopyState();
      setCopyAnnouncement('');
      void loadCode();
    } else {
      setPair(null);
      resetCopyState();
    }
  }, [open, loadCode, resetCopyState]);

  useEffect(() => {
    if (!open || !pair || pairedName) return;
    const before = new Set(existingHostIds);
    let sec = 0;
    let busy = false;
    const id = window.setInterval(async () => {
      sec += 1;
      setCountdown(fmtCountdown(pair.expiresAt));
      if (sec % 2 === 0 && !busy) {
        busy = true;
        try {
          const hs = await api.listHosts();
          const added = hs.ok ? hs.data.hosts?.find((h) => !before.has(h.id)) : undefined;
          if (added) {
            window.clearInterval(id);
            setPairedName(added.name);
            await onPaired(added.id);
          }
        } finally {
          busy = false;
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, pair, pairedName, existingHostIds, onPaired]);

  const origin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'https://musedesk.cc';

  const activeCommand = pair
    ? resolveInstallCommand(platform, pair.command, pair.windowsCommand, origin, pair.code)
    : '';

  const handlePlatformChange = (next: InstallPlatform) => {
    setPlatform(next);
    resetCopyState();
  };

  const handleCopy = async () => {
    if (!activeCommand) return;
    const ok = await copyTextWithFallback(activeCommand);
    if (!ok) {
      setCopyFallback(true);
      return;
    }
    setCopyFallback(false);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setCopied(true);
    setCopyAnnouncement(pick('已复制安装命令', 'Install command copied'));
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="add-host-modal">
        {pairedName ? (
          <div className="flex flex-col items-center py-3 text-center">
            <span className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-[#34c759] text-white shadow-lg">
              <Check size={32} strokeWidth={3} />
            </span>
            <h2 className="mt-4 text-[22px] font-bold">
              {isSimple ? pick('电脑已连接', 'Computer Connected') : pick('主机已接入', 'Host Connected')}
            </h2>
            <p className="mt-1 text-sm text-[var(--ink-2)]">
              {isSimple
                ? pick(
                    `${pairedName} 已连入工作台，现在可以雇佣你的第一位 AI 员工。`,
                    `${pairedName} is now connected. You can hire your first AI employee.`,
                  )
                : pick(
                    `${pairedName} 已连入工作台，现在可以创建你的第一个 Agent。`,
                    `${pairedName} is now connected. You can create your first Agent.`,
                  )}
            </p>
            <div className="mt-6 flex w-full gap-2.5">
              <button type="button" onClick={onClose} className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold">
                {pick('稍后', 'Later')}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCreateAgent();
                }}
                className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white dark:bg-[#0068d6]"
              >
                {isSimple ? pick('雇佣 AI 员工', 'Hire AI Employee') : pick('创建 Agent', 'Create Agent')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center text-center">
              <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <Server size={26} />
              </span>
              <h2 className="mt-3 text-[21px] font-bold tracking-tight">
                {pick('在你的电脑上运行', 'Run on Your Computer')}
              </h2>
              <p className="mt-1 text-sm text-[var(--ink-2)]">
                {isSimple
                  ? pick(
                      '支持 macOS、Linux 与 Windows，运行后自动安装本机助手并加密连接。',
                      'Supports macOS, Linux, and Windows. Installs Local Helper and connects securely.',
                    )
                  : pick(
                      '支持 macOS、Linux 与 Windows，运行后自动下载本机节点并加密配对。',
                      'Supports macOS, Linux, and Windows. Downloads the local node and pairs over an encrypted connection.',
                    )}
              </p>
            </div>

            <div className="mt-5">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--ink-2)]">
                  <Loader2 size={16} className="animate-spin" /> {pick('正在生成配对码…', 'Generating pair code…')}
                </div>
              ) : error ? (
                <div className="rounded-2xl bg-red-500/10 p-4 text-center text-sm text-red-500">
                  {error}
                  <button type="button" onClick={loadCode} className="ml-3 underline">
                    {pick('重试', 'Retry')}
                  </button>
                </div>
              ) : (
                pair && (
                  <>
                    <div className="mb-3 flex justify-center">
                      <InstallPlatformTabs variant="app" value={platform} onChange={handlePlatformChange} />
                    </div>

                    <div className="flex items-start gap-3 rounded-2xl bg-[#14161f] p-3.5 font-mono text-[12.5px] leading-relaxed text-zinc-100 shadow-md">
                      <code
                        data-testid="install-command-code"
                        data-platform={platform}
                        className="min-w-0 flex-1 break-all whitespace-pre-wrap"
                      >
                        {platform === 'windows' ? (
                          <span data-testid="install-command-prompt" aria-hidden="true" className="select-none text-sky-400">
                            {'PS> '}
                          </span>
                        ) : (
                          <span data-testid="install-command-prompt" aria-hidden="true" className="select-none text-zinc-400">
                            {'$ '}
                          </span>
                        )}
                        {activeCommand}
                      </code>
                      <button
                        type="button"
                        data-testid="install-command-copy"
                        onClick={handleCopy}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-sans text-xs font-semibold transition ${
                          copied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                        }`}
                      >
                        {copied ? <Check size={13} /> : <Copy size={13} />}
                        {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
                      </button>
                    </div>
                    <span className="sr-only" aria-live="polite">
                      {copyAnnouncement}
                    </span>

                    {platform === 'windows' ? (
                      <p
                        data-testid="install-windows-hint"
                        className="mt-2 flex items-start gap-1.5 text-left text-xs leading-relaxed text-[var(--ink-2)]"
                      >
                        <Terminal size={13} className="mt-0.5 shrink-0" />
                        <span>
                          {pick(
                            '按 Win + X 打开「终端」或「PowerShell」粘贴运行（请勿使用旧版 CMD）。',
                            'Press Win + X, open Terminal or PowerShell, then paste and run (not Command Prompt).',
                          )}
                        </span>
                      </p>
                    ) : (
                      <p className="mt-2 flex items-start gap-1.5 text-left text-xs leading-relaxed text-[var(--ink-2)]">
                        <Terminal size={13} className="mt-0.5 shrink-0" />
                        <span>
                          {pick('打开「终端」粘贴并按回车运行。', 'Open Terminal, paste the command, and press Enter.')}
                        </span>
                      </p>
                    )}

                    {copyFallback && (
                      <p className="mt-1.5 text-left text-xs text-amber-600 dark:text-amber-400">
                        {pick(
                          '当前浏览器限制自动复制，请手动选中上方命令复制。',
                          'Clipboard access is unavailable here. Please select and copy the command above manually.',
                        )}
                      </p>
                    )}

                    <div
                      data-testid="add-host-upgrade-notice"
                      className="mt-3 flex min-w-0 items-start gap-2.5 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)] px-3.5 py-2.5 text-left break-words"
                    >
                      <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[#0f766e] dark:text-[#5eead4]" aria-hidden="true" />
                      <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-2)]">
                        <div className="font-semibold text-[var(--ink)]">
                          {isSimple
                            ? pick('仅用于连接新电脑', 'For connecting a new computer')
                            : pick('仅用于接入新主机', 'For connecting a new host')}
                        </div>
                        <p className="mt-0.5">
                          {isSimple ? (
                            pick(
                              '已经连过的电脑要更新版本，请直接在顶部点电脑名称选择「一键升级」，无需解绑。就算再次运行上方命令，也会自动保留原来的连接和本地聊天记录。',
                              'To update a computer that is already connected, open it from the top bar and choose Update Now — no unlinking needed. Even if you run the command above again, your connection and local chat history stay intact.',
                            )
                          ) : (
                            <>
                              {pick(
                                '已有主机升级请直接在主机详情点击「一键升级」，或在终端运行 ',
                                'To update an existing host, use Update Now in Host Details or run ',
                              )}
                              <code className="inline-block max-w-full rounded bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] break-words dark:bg-white/10">
                                musedesk-node upgrade
                              </code>
                              {pick(
                                '，无需解绑。即使再次运行上方安装命令，也会自动原地升级并保留原有绑定和本地记录。',
                                ' — no unbinding needed. Re-running the install command above also upgrades in place and keeps your binding and local history.',
                              )}
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="mt-6 flex flex-col items-center gap-1.5 text-center">
                      <div className="relative mb-2 h-16 w-16">
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="absolute inset-5 rounded-full bg-[var(--accent)] shadow-[0_0_0_6px_var(--accent-soft)]" />
                      </div>
                      <div className="text-[15px] font-semibold">
                        {isSimple ? pick('等待电脑连接', 'Waiting for computer to connect') : pick('等待主机上线', 'Waiting for host to connect')}
                      </div>
                      <div className="font-mono text-xs text-[var(--ink-2)]">
                        {pick('配对码 ', 'Pair code ')}
                        <b>{pair.code}</b>
                        {' · '}
                        {pick(`${countdown} 后失效`, `expires in ${countdown}`)}
                      </div>
                    </div>
                  </>
                )
              )}
            </div>

            <div className="mt-6">
              <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
                {pick('关闭', 'Close')}
              </button>
            </div>
          </>
        )}
      </div>
    </ModalShell>
  );
}

const CLI_UPGRADE_CMD = 'musedesk-node upgrade';

export function HostDetailModal({
  open,
  onClose,
  host,
  agentCount,
  enabledSkillCount,
  uiMode = 'geek',
  upgradeTarget = null,
  upgradeState,
  diagnosticsState,
  onTriggerUpgrade,
  onRequestDiagnostics,
  onAddHost,
  onOpenEngines,
  onRemoveHost,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agentCount: number;
  enabledSkillCount: number;
  uiMode?: UIMode;
  upgradeTarget?: UpgradeTarget | null;
  upgradeState?: NodeUpgradeState;
  diagnosticsState?: HostDiagnosticsState;
  onTriggerUpgrade?: () => void;
  onRequestDiagnostics?: () => void;
  onAddHost: () => void;
  onOpenEngines?: () => void;
  onRemoveHost: (hostId: string) => Promise<boolean>;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [armed, setArmed] = useState(false);
  const [cliCopied, setCliCopied] = useState(false);
  const [cliCopyFallback, setCliCopyFallback] = useState(false);
  const [cliCopyAnnouncement, setCliCopyAnnouncement] = useState('');
  const cliCopyTimerRef = useRef<number | null>(null);

  const resetCliCopy = useCallback(() => {
    if (cliCopyTimerRef.current !== null) {
      window.clearTimeout(cliCopyTimerRef.current);
      cliCopyTimerRef.current = null;
    }
    setCliCopied(false);
    setCliCopyFallback(false);
    setCliCopyAnnouncement('');
  }, []);

  useEffect(() => {
    if (!open) {
      setArmed(false);
      resetCliCopy();
    }
  }, [open, resetCliCopy]);

  useEffect(() => {
    resetCliCopy();
  }, [host?.id, resetCliCopy]);

  useEffect(() => {
    return () => {
      if (cliCopyTimerRef.current !== null) {
        window.clearTimeout(cliCopyTimerRef.current);
        cliCopyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyCliUpgrade = async () => {
    const ok = await copyTextWithFallback(CLI_UPGRADE_CMD);
    if (cliCopyTimerRef.current !== null) {
      window.clearTimeout(cliCopyTimerRef.current);
      cliCopyTimerRef.current = null;
    }
    if (ok) {
      setCliCopied(true);
      setCliCopyFallback(false);
      setCliCopyAnnouncement(pick('已复制升级命令', 'Upgrade command copied'));
      cliCopyTimerRef.current = window.setTimeout(() => {
        setCliCopied(false);
        cliCopyTimerRef.current = null;
      }, 1600);
    } else {
      setCliCopied(false);
      setCliCopyFallback(true);
      setCliCopyAnnouncement('');
    }
  };

  if (!host) return null;
  const customEngines = getCustomHostEngines(host);
  const formattedNodeVersion = formatNodeVersion(host.nodeVersion);
  const targetVerBadge = formatVersionBadge(upgradeState?.targetVersion || upgradeTarget?.targetVersion);
  const upgrading = isUpgradeBusyPhase(upgradeState?.phase);
  const showVersionRow = Boolean(formattedNodeVersion || upgradeTarget || upgradeState);

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="host-detail-modal">
      <div className="flex flex-col items-center text-center">
        <HostIcon kind={host.kind} size={62} />
        <h2 className="mt-3 text-[21px] font-bold">{host.name}</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          {isSimple
            ? `${host.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}`
            : `${host.os} ${host.arch} · ${host.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}`}
        </p>
      </div>

      {!isSimple && (
      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('AI 引擎', 'AI Engines')}</span>
          {onOpenEngines && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenEngines();
              }}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 dark:text-[#60a5fa]"
            >
              <Plug size={12} />
              <span>{pick('管理引擎', 'Manage Engines')}</span>
            </button>
          )}
        </div>
        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
          {BUILTIN_ENGINES.map((e) => {
            const en = host.engines[e];
            const hint =
              e === 'Claude'
                ? pick('在本机终端执行 claude auth login 登录', 'Run `claude auth login` on this host')
                : e === 'Codex'
                  ? pick('在本机终端执行 codex login 登录', 'Run `codex login` on this host')
                  : pick('在 Antigravity 应用中登录账号', 'Sign in inside the Antigravity app');
            return (
              <div key={e} className="flex items-center gap-3 px-4 py-3">
                <EngineLogo engine={e} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{ENGINE_FULL[e]}</div>
                  <div className="truncate text-xs text-[var(--ink-2)]">
                    {en?.logged ? en.account || pick('已登录', 'Signed in') : hint}
                  </div>
                </div>
                {en?.logged ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34c759]">
                    <Check size={14} strokeWidth={2.8} /> {pick('已登录', 'Signed in')}
                  </span>
                ) : (
                  <span className="text-xs text-[var(--ink-3)]">{pick('未登录', 'Signed out')}</span>
                )}
              </div>
            );
          })}
          {customEngines.map((ce) => {
            const ready = isEngineReady(host, ce.engine);
            const uiKey = toUIEngineKey(ce.engine);
            const isCli = isPluginCliEngine(ce);
            const subtitle = isCli
              ? `${ce.command || ce.accountLabel || ce.engine}${ce.version ? ` · ${ce.version}` : ''}`
              : ce.model || ce.accountLabel || ce.engine;
            return (
              <div key={ce.engine} className="flex items-center gap-3 px-4 py-3">
                <EngineLogo engine={uiKey} provider={ce.provider} kind={ce.kind} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold">{ce.displayName || uiKey}</span>
                    {isCli ? (
                      <span className="rounded-full bg-teal-500/14 px-1.5 py-0.5 text-[10px] font-semibold text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]">
                        {pick('本机 CLI', 'CLI')}
                      </span>
                    ) : (
                      <span className="rounded-full bg-[var(--surface-solid)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
                        API
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-xs text-[var(--ink-2)]">
                    {subtitle}
                  </div>
                </div>
                {ready ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34c759]">
                    <Check size={14} strokeWidth={2.8} /> {pick('就绪', 'Ready')}
                  </span>
                ) : (
                  <span className="text-xs text-[var(--ink-2)]">
                    {ce.enabled === false
                      ? pick('已停用', 'Disabled')
                      : isCli && ce.installed === false
                        ? pick('未找到命令', 'Command not found')
                        : pick('未就绪', 'Unavailable')}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-[var(--ink-2)]">
          {pick(
            '登录态、API Key、环境变量与源码仅保存在本机，服务端拿不到你的任何账号凭证。',
            'Logins, API keys, env vars, and source code stay strictly on your local computer.',
          )}
        </p>
      </div>
      )}

      <div className="mt-4 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] text-sm">
        {showVersionRow && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div className="min-w-0">
              <div>
                {isSimple ? pick('本机助手与更新', 'Local Helper & Updates') : pick('节点版本与更新', 'Node Version & Updates')}
              </div>
              <div
                data-testid="host-detail-node-version"
                className="mt-0.5 truncate font-mono text-xs text-[var(--ink-2)]"
              >
                {formattedNodeVersion || pick('旧版本', 'Legacy version')}
                {upgradeTarget && targetVerBadge ? ` → ${targetVerBadge}` : ''}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {upgrading ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                  <Loader2 size={12} className="animate-spin" />
                  <span>
                    {upgradeState?.phase === 'restarting'
                      ? pick('正在重启…', 'Restarting…')
                      : pick('更新中…', 'Updating…')}
                  </span>
                </span>
              ) : upgradeTarget && onTriggerUpgrade ? (
                <button
                  type="button"
                  data-testid="host-detail-upgrade-btn"
                  onClick={onTriggerUpgrade}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 dark:bg-[#0068d6]"
                >
                  <ArrowUpCircle size={13} />
                  <span>{pick('一键升级', 'Update Now')}</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34c759]">
                  <Check size={13} strokeWidth={2.8} />
                  <span>{pick('已是最新版本', 'Up to date')}</span>
                </span>
              )}
            </div>
          </div>
        )}
        {!isSimple && (
          <div data-testid="host-detail-cli-upgrade" className="min-w-0 px-4 py-3 text-left">
            <div className="font-medium text-[var(--ink)]">
              {pick('终端无损升级', 'Terminal In-Place Upgrade')}
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-2)] break-words">
              {host.status !== 'online'
                ? pick(
                    '主机当前离线，可在本机终端运行以下命令升级，保留绑定与本地记录：',
                    'Host is offline. Run this in your local terminal to upgrade without losing bindings or history:',
                  )
                : pick(
                    '离线或偏好命令行时，可在本机终端运行（无需解绑，保留本地记录）：',
                    'Prefer the terminal or upgrading offline? Run locally (no unbinding, keeps local history):',
                  )}
            </p>
            <div className="mt-2 flex min-w-0 items-center gap-2 rounded-xl bg-[#14161f] px-3 py-2 font-mono text-xs leading-relaxed text-zinc-100">
              <code data-testid="host-detail-cli-upgrade-code" className="min-w-0 flex-1 break-all">
                <span aria-hidden="true" className="select-none text-zinc-400">
                  ${' '}
                </span>
                {CLI_UPGRADE_CMD}
              </code>
              <button
                type="button"
                data-testid="host-detail-cli-upgrade-copy"
                onClick={handleCopyCliUpgrade}
                className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  cliCopied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                }`}
              >
                {cliCopied ? <Check size={12} /> : <Copy size={12} />}
                <span>{cliCopied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
              </button>
            </div>
            <span className="sr-only" aria-live="polite">
              {cliCopyAnnouncement}
            </span>
            {cliCopyFallback && (
              <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">
                {pick(
                  '当前浏览器限制自动复制，请手动选中上方命令复制。',
                  'Clipboard access is unavailable here. Please select and copy the command above manually.',
                )}
              </p>
            )}
          </div>
        )}
        <div className="flex items-center justify-between px-4 py-3">
          <span>{isSimple ? pick('团队成员', 'Team Members') : pick('Agent', 'Agents')}</span>
          <span className="text-[var(--ink-2)]">
            {isSimple ? pick(`${agentCount} 位`, `${agentCount}`) : pick(`${agentCount} 个`, `${agentCount}`)}
          </span>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <span>{isSimple ? pick('已启用专业技能', 'Enabled Skills') : pick('已启用全局技能', 'Enabled Global Skills')}</span>
          <span className="text-[var(--ink-2)]">
            {isSimple ? pick(`${enabledSkillCount} 项`, `${enabledSkillCount}`) : pick(`${enabledSkillCount} 个`, `${enabledSkillCount}`)}
          </span>
        </div>
      </div>

      <HostDiagnosticsSection
        open={open}
        host={host}
        diagnosticsState={diagnosticsState}
        onRequestDiagnostics={onRequestDiagnostics}
      />

      <button
        type="button"
        onClick={() => setArmed(true)}
        className="mt-4 w-full rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
      >
        <div className="text-sm font-semibold text-red-500">
          {isSimple ? pick('解绑这台电脑', 'Unlink This Computer') : pick('解绑这台主机', 'Unlink This Host')}
        </div>
        <div className="text-xs text-[var(--ink-2)]">
          {isSimple
            ? pick('断开远程连接，你的本机文件不受影响', 'Disconnects the remote link without affecting your local files')
            : pick('断开远程通道，你的本机代码和 AI 登录状态不受影响', 'Disconnects the remote tunnel without affecting local code or AI logins')}
        </div>
      </button>

      <ConfirmDialog
        open={armed}
        tone="danger"
        title={pick(`确认解绑「${host.name}」？`, `Unlink "${host.name}"?`)}
        description={
          isSimple
            ? pick(
                '将断开远程连接并从列表移除这台电脑，你的本地文件不受影响。如只需更新版本，请取消并使用一键升级。',
                'This disconnects and removes this computer from your list. Local files stay untouched. If you only want to update, cancel and use Update Now instead.',
              )
            : pick(
                '将断开远程通道并从列表移除该主机，你电脑上的代码、本地会话和 AI 登录状态均不受影响。如只需升级节点，请取消并运行 musedesk-node upgrade 或使用一键升级。',
                'This disconnects the remote tunnel and removes the host from your list. Local code, sessions, and AI logins remain untouched. If you only want to upgrade, cancel and run musedesk-node upgrade or use Update Now.',
              )
        }
        confirmLabel={pick('确认解绑', 'Unlink')}
        onCancel={() => setArmed(false)}
        onConfirm={async () => {
          const ok = await onRemoveHost(host.id);
          setArmed(false);
          if (ok) onClose();
        }}
      />

      <div className="mt-6 flex gap-2.5">
        <button
          type="button"
          onClick={() => {
            onClose();
            onAddHost();
          }}
          className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold"
        >
          {isSimple ? pick('接入新电脑', 'Connect Computer') : pick('接入新主机', 'Add New Host')}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white dark:bg-[#0068d6]"
        >
          {pick('完成', 'Done')}
        </button>
      </div>
      </div>
    </ModalShell>
  );
}

export function AccountModal({
  open,
  onClose,
  user,
  hostCount,
  agentCount,
  skillCount,
  activeHost,
  hasUpgradeAvailable = false,
  uiMode = 'geek',
  onChangeUIMode,
  onOpenHost,
  onOpenSkills,
  onLogout,
}: {
  open: boolean;
  onClose: () => void;
  user: User | null;
  hostCount: number;
  agentCount: number;
  skillCount: number;
  activeHost: Host | null;
  hasUpgradeAvailable?: boolean;
  uiMode?: UIMode;
  onChangeUIMode?: (mode: UIMode) => void;
  onOpenHost: () => void;
  onOpenSkills: () => void;
  onLogout: () => Promise<void>;
}) {
  const { pick } = useT();
  if (!user) return null;
  const isSimple = uiMode === 'simple';
  const initial = (user.displayName || user.email || 'U').slice(0, 1).toUpperCase();

  const billing = getMuseDeskPlugins().billing;

  return (
    <ModalShell open={open} onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-18 w-18 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-3xl font-bold text-white shadow-md">
          {initial}
        </span>
        <h2 className="mt-3 text-[21px] font-bold">{user.displayName || user.email}</h2>
        <p className="text-sm text-[var(--ink-2)]">{user.email}</p>
      </div>

      <div className="mt-5 rounded-[22px] bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#bf5af2] p-5 text-white shadow-[0_18px_36px_-18px_rgba(10,132,255,0.8)]">
        <div className="text-lg font-bold">{billing.planTitle(user)}</div>
        <div className="text-xs opacity-85">{billing.planSubtitle(user)}</div>
        <div className="mt-4 flex gap-6">
          <div>
            <div className="text-xl font-bold tabular-nums">{hostCount}</div>
            <div className="text-xs opacity-80">{isSimple ? pick('台电脑', 'Computers') : pick('台主机', 'Hosts')}</div>
          </div>
          <div>
            <div className="text-xl font-bold tabular-nums">{agentCount}</div>
            <div className="text-xs opacity-80">{isSimple ? pick('位成员', 'Members') : pick('个 Agent', 'Agents')}</div>
          </div>
          <div>
            <div className="text-xl font-bold tabular-nums">{skillCount}</div>
            <div className="text-xs opacity-80">{isSimple ? pick('项技能', 'Skills') : pick('个技能', 'Skills')}</div>
          </div>
        </div>
        <BillingSlot identity={user} />
      </div>

      <div className="mt-4 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] text-sm">
        {onChangeUIMode && (
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{pick('界面模式', 'Interface Mode')}</div>
              <div className="text-xs text-[var(--ink-2)]">
                {pick(
                  '简洁模式聚焦日常对话与文件；极客模式开放终端、代码改动与记忆工具',
                  'Simple focuses on chat and files; Geek unlocks CLI, diffs, and memory tools',
                )}
              </div>
            </div>
            <UIModeSwitcher size="sm" compactLabels value={uiMode} onChange={onChangeUIMode} className="shrink-0" />
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenHost();
          }}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-[var(--fill)]"
        >
          <div className="min-w-0 flex-1">
            <div className="font-medium">
              {activeHost
                ? isSimple
                  ? pick('本机助手与更新', 'Local Helper & Updates')
                  : pick('主机和终端', 'Hosts & Terminals')
                : pick('接入第一台电脑', 'Connect Your First Computer')}
            </div>
            <div className="truncate text-xs text-[var(--ink-2)]">
              {activeHost
                ? `${activeHost.name} · ${activeHost.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}`
                : pick('生成配对码连接你的电脑', 'Generate a pair code to connect your computer')}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {hasUpgradeAvailable && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] dark:bg-[#60a5fa]" />
                {pick('有新版本', 'Update')}
              </span>
            )}
            <ChevronRight size={16} className="text-[var(--ink-3)]" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSkills();
          }}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--fill)]"
        >
          <div>
            <div className="font-medium">
              {isSimple ? pick('专业技能库', 'Skills Library') : pick('全局技能', 'Global Skills')}
            </div>
            <div className="text-xs text-[var(--ink-2)]">
              {isSimple
                ? pick('管理官方精选与本机专业技能开关', 'Browse and toggle official and local skills')
                : pick('装一次，所有在线主机自动同步', 'Install once, synced automatically across online hosts')}
            </div>
          </div>
          <ChevronRight size={16} className="text-[var(--ink-3)]" />
        </button>

        <Link to="/" onClick={onClose} className="flex w-full items-center justify-between px-4 py-3 hover:bg-[var(--fill)]">
          <div>
            <div className="font-medium">{pick('官网首页', 'MuseDesk Homepage')}</div>
            <div className="text-xs text-[var(--ink-2)]">{pick('返回 MuseDesk 首页', 'Return to MuseDesk landing page')}</div>
          </div>
          <ChevronRight size={16} className="text-[var(--ink-3)]" />
        </Link>
      </div>

      <button
        type="button"
        onClick={async () => {
          onClose();
          await onLogout();
        }}
        className="mt-3 w-full rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left text-sm font-semibold text-red-500 hover:bg-red-500/10"
      >
        {pick('退出登录', 'Sign Out')}
      </button>

      <div className="mt-5">
        <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
          {pick('完成', 'Done')}
        </button>
      </div>
    </ModalShell>
  );
}
