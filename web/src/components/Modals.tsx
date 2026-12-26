import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Check, ChevronDown, ChevronRight, Copy, Folder, FolderGit2, Layers, Loader2, Plug, RefreshCw, Server, Sparkles, Terminal, Trash2, Users } from 'lucide-react';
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
  getCustomHostEngines,
  getEngineDisplayName,
  getEngineInfo,
  getFirstReadyEngine,
  getRolePreset,
  isBuiltinEngine,
  isEngineReady,
  isProfileEmpty,
  normalizeAgentProfile,
  ROLE_PRESETS,
  toUIEngineKey,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { BillingSlot } from '@/plugins/edition';
import type { WsConnectionStatus } from '@/lib/ws';
import { AgentAvatar, EngineLogo, HostIcon } from '@/components/Avatar';
import { AgentProfileEditor } from '@/components/AgentProfileEditor';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import { UIModeSwitcher } from '@/components/UIModeSwitcher';
import type { UIMode } from '@/lib/uiMode';
import type { Agent, AgentProfile, EngineKey, Host, PairCodeResponse, Skill, User, WorkspaceInfo } from '@/types/musedesk';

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
    if (!p || p.key === 'custom') return { summary: '', strengths: [], examplePrompts: [], boundSkills: [] };
    const seed = p.defaultProfile[langKey];
    return {
      summary: seed.summary ?? '',
      strengths: [...(seed.strengths ?? [])],
      examplePrompts: [...(seed.examplePrompts ?? [])],
      boundSkills: [],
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
    ? pick('创建中…', 'Creating…')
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
              : pick('该引擎未登录', 'Engine not logged in')
            : pick('创建', 'Create');

  const normalizedPreview = normalizeAgentProfile(profile);
  const profileIsEmpty = isProfileEmpty(profile);
  const previewStrengths = normalizedPreview?.strengths ?? [];
  const previewPromptCount = normalizedPreview?.examplePrompts?.length ?? 0;
  const previewSkillCount = normalizedPreview?.boundSkills?.length ?? 0;

  return (
    <ModalShell open={open} wide onClose={creating ? () => {} : onClose}>
      <div className="flex flex-col items-center text-center">
        <AgentAvatar name={name.trim() || activeDefaultName || '?'} grad={existingCount} size={72} />
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">{pick('创建 Agent', 'Create Agent')}</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          {isSimple
            ? pick(
                '创建一个长期记住分工的助手，之后随时可以拉它进群协作。',
                'Create an assistant that remembers its role and can join group chats anytime.',
              )
            : pick(
                '一个 Agent 就是一个长期对话，随时可拉进群或切引擎。',
                'Each Agent is a persistent conversation you can invite into groups or switch engines anytime.',
              )}
        </p>
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{pick('名字', 'Name')}</label>
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameTouched(e.target.value.trim().length > 0);
            }}
            placeholder={
              activeDefaultName
                ? pick(`例如：${activeDefaultName}`, `e.g. ${activeDefaultName}`)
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
              <span className="text-xs font-semibold text-[var(--ink)]">{pick('能力名片', 'Ability Profile')}</span>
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
                      · {pick(`${previewSkillCount} 个 Skill`, `${previewSkillCount} skills`)}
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
                    ? pick('请先接入你的电脑后再创建助手。', 'Connect your computer before creating an assistant.')
                    : !hostOnline
                      ? pick(
                          '你的电脑当前未在线，请先在电脑端启动连接后再创建助手。',
                          'Your computer is offline. Start MuseDesk on that machine before creating an assistant.',
                        )
                      : pick(
                          '这台电脑尚未就绪可用的 AI 服务，请先完成本机终端登录或添加 API 引擎。',
                          'No AI service is ready on this computer yet. Sign in to a local CLI or add an API engine first.',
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
              {pick('本地终端', 'Local CLIs')}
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
          {customEngines.length > 0 && (
            <div className="mt-2.5">
              <div className="mb-1 text-[11px] font-medium text-[var(--ink-3)]">
                {pick('自定义 API', 'Custom APIs')}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {customEngines.map((ce) => {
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
                      <span className="mt-0.5 w-full truncate font-mono text-[10.5px] text-[var(--ink-3)]">
                        {ce.model || ce.accountLabel || ce.engine}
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
                  `「${selectedDisplayName}」当前已停用或缺少环境变量，请先在引擎管理中检查。`,
                  `"${selectedDisplayName}" is disabled or missing its env var. Check engine settings first.`,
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
                        <span>{pick('或添加 DeepSeek / Kimi 等 API 引擎', 'Or add DeepSeek / Kimi API engines')}</span>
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

export function CreateGroupModal({
  open,
  onClose,
  agents,
  wsStatus = 'connected',
  creating = false,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  agents: Agent[];
  wsStatus?: WsConnectionStatus;
  creating?: boolean;
  onCreate: (name: string, memberRawIds: string[], leadRawId: string) => boolean | void;
}) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setPicked([]);
      setErr('');
      setSubmitted(false);
    }
  }, [open]);

  useEffect(() => {
    if (submitted && !creating && open) {
      setSubmitted(false);
      onClose();
    }
  }, [submitted, creating, open, onClose]);

  const toggle = (rawId: string) => {
    setErr('');
    setPicked((prev) => (prev.includes(rawId) ? prev.filter((x) => x !== rawId) : [...prev, rawId]));
  };

  const canCreate = picked.length >= 2 && wsStatus === 'connected' && !creating;

  return (
    <ModalShell open={open} onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Users size={26} />
        </span>
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">发起群聊</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">群里成员共用同一个项目目录和对话记录，可以互相接力推进。</p>
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">群名</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：核心功能协同群"
            className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        <div>
          <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">选择成员</div>
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
            {agents.length === 0 ? (
              <div className="p-4 text-sm text-[var(--ink-3)]">当前主机还没有 Agent，请先创建至少 2 个 Agent。</div>
            ) : (
              agents.map((a) => {
                const idx = picked.indexOf(a.rawId);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggle(a.rawId)}
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-[var(--fill)]"
                  >
                    <AgentAvatar name={a.name} grad={a.grad} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-sm font-semibold">
                        <span className="truncate">{a.name}</span>
                        {idx === 0 && (
                          <span className="rounded-full bg-[var(--fill-strong)] px-2 py-0.5 text-[10.5px] font-semibold">
                            组长
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--ink-2)]">
                        {a.role} · {a.engine}
                      </div>
                    </div>
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full border transition ${
                        idx >= 0
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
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
          <p className={`mt-2 text-xs ${err ? 'text-red-500' : 'text-[var(--ink-2)]'}`}>
            {err || '第一个选中的成员担任组长，负责拆解任务并分配给其他人。'}
          </p>
        </div>
      </div>

      <div className="mt-6 flex gap-2.5">
        <button
          type="button"
          disabled={creating}
          onClick={onClose}
          className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold disabled:opacity-45"
        >
          取消
        </button>
        <button
          type="button"
          disabled={!canCreate}
          onClick={() => {
            if (picked.length < 2) {
              setErr('至少选 2 个 Agent 才能拉群');
              return;
            }
            const ok = onCreate(name.trim(), picked, picked[0]);
            if (ok === true) setSubmitted(true);
            else if (ok === undefined) onClose();
          }}
          className="inline-flex h-10.5 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-45"
        >
          {creating && <Loader2 size={15} className="animate-spin" />}
          {creating ? '创建中…' : wsStatus !== 'connected' ? '连接主机中…' : picked.length < 2 ? '至少选 2 位成员' : '创建群聊'}
        </button>
      </div>
    </ModalShell>
  );
}

export function SkillsModal({
  open,
  onClose,
  skills,
  onInstall,
  onToggle,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  skills: Skill[];
  onInstall: (source: string) => Promise<boolean>;
  onToggle: (name: string, enabled: boolean) => Promise<void>;
  onDelete?: (name: string) => Promise<void>;
}) {
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);

  const handleInstall = async () => {
    if (!source.trim() || busy) return;
    setBusy(true);
    const ok = await onInstall(source.trim());
    setBusy(false);
    if (ok) setSource('');
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Layers size={26} />
        </span>
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">全局技能中心</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          你只管安装一次，自动同步到 Claude Code、Codex 与Antigravity，并通过本地 MCP 自动按需触发——无需手动输入斜杠命令。
        </p>
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
          <Check size={13} strokeWidth={2.6} />
          Agent 智能自动调用已开启
        </div>
      </div>

      <div className="mt-5 flex gap-2">
        <input
          value={source}
          onChange={(e) => setSource(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleInstall();
          }}
          placeholder="GitHub 仓库，例如 obra/superpowers"
          className="h-11 flex-1 rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-[13px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleInstall()}
          className="h-11 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {busy ? '安装中…' : '安装'}
        </button>
      </div>

      <div className="mt-5">
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">已安装</div>
        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
          {skills.length === 0 ? (
            <div className="p-4 text-sm text-[var(--ink-3)]">
              还没有安装全局技能。在上方输入 GitHub 仓库地址即可安装并自动同步。
            </div>
          ) : (
            skills.map((s) => (
              <div key={s.name} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-[13.5px] font-semibold">{s.name}</div>
                  <div className="truncate text-xs text-[var(--ink-2)]">{s.description}</div>
                </div>
                {onDelete && (
                  <button
                    type="button"
                    onClick={() => void onDelete(s.name)}
                    className="rounded-lg p-1.5 text-[var(--ink-3)] hover:bg-red-500/10 hover:text-red-500"
                    title="移除技能"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={s.enabled}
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
            ))
          )}
        </div>
      </div>

      <div className="mt-6">
        <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
          完成
        </button>
      </div>
    </ModalShell>
  );
}

export function AddHostWizardModal({
  open,
  onClose,
  existingHostIds,
  onPaired,
  onCreateAgent,
}: {
  open: boolean;
  onClose: () => void;
  existingHostIds: string[];
  onPaired: (hostId: string) => Promise<void>;
  onCreateAgent: () => void;
}) {
  const { pick } = useT();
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
            <h2 className="mt-4 text-[22px] font-bold">{pick('主机已接入', 'Host Connected')}</h2>
            <p className="mt-1 text-sm text-[var(--ink-2)]">
              {pick(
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
                className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white"
              >
                {pick('创建 Agent', 'Create Agent')}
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
                {pick(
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

                    <div className="mt-6 flex flex-col items-center gap-1.5 text-center">
                      <div className="relative mb-2 h-16 w-16">
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="absolute inset-5 rounded-full bg-[var(--accent)] shadow-[0_0_0_6px_var(--accent-soft)]" />
                      </div>
                      <div className="text-[15px] font-semibold">{pick('等待主机上线', 'Waiting for host to connect')}</div>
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

export function HostDetailModal({
  open,
  onClose,
  host,
  agentCount,
  enabledSkillCount,
  onAddHost,
  onOpenEngines,
  onRemoveHost,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agentCount: number;
  enabledSkillCount: number;
  onAddHost: () => void;
  onOpenEngines?: () => void;
  onRemoveHost: (hostId: string) => Promise<boolean>;
}) {
  const { pick } = useT();
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!open) setArmed(false);
  }, [open]);

  if (!host) return null;
  const customEngines = getCustomHostEngines(host);
  const formattedNodeVersion = formatNodeVersion(host.nodeVersion);

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div className="flex flex-col items-center text-center">
        <HostIcon kind={host.kind} size={62} />
        <h2 className="mt-3 text-[21px] font-bold">{host.name}</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          {host.os} {host.arch} · {host.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}
        </p>
      </div>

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
            return (
              <div key={ce.engine} className="flex items-center gap-3 px-4 py-3">
                <EngineLogo engine={uiKey} provider={ce.provider} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold">{ce.displayName || uiKey}</span>
                    <span className="rounded-full bg-[var(--surface-solid)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
                      API
                    </span>
                  </div>
                  <div className="truncate font-mono text-xs text-[var(--ink-2)]">
                    {ce.model || ce.accountLabel || ce.engine}
                  </div>
                </div>
                {ready ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34c759]">
                    <Check size={14} strokeWidth={2.8} /> {pick('就绪', 'Ready')}
                  </span>
                ) : (
                  <span className="text-xs text-[var(--ink-3)]">
                    {ce.enabled === false ? pick('已停用', 'Disabled') : pick('未就绪', 'Unavailable')}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-[var(--ink-2)]">
          {pick(
            '登录态、API Key 与源码仅保存在本机，服务端拿不到你的任何账号凭证。',
            'Logins, API keys, and source code stay strictly on your local computer.',
          )}
        </p>
      </div>

      <div className="mt-4 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] text-sm">
        {formattedNodeVersion && (
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span>{pick('节点版本', 'Node Version')}</span>
            <span data-testid="host-detail-node-version" className="min-w-0 truncate font-mono text-[var(--ink-2)]">
              {formattedNodeVersion}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between px-4 py-3">
          <span>{pick('Agent', 'Agents')}</span>
          <span className="text-[var(--ink-2)]">{pick(`${agentCount} 个`, `${agentCount}`)}</span>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <span>{pick('已启用全局技能', 'Enabled Global Skills')}</span>
          <span className="text-[var(--ink-2)]">{pick(`${enabledSkillCount} 个`, `${enabledSkillCount}`)}</span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setArmed(true)}
        className="mt-4 w-full rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
      >
        <div className="text-sm font-semibold text-red-500">{pick('解绑这台主机', 'Unlink This Host')}</div>
        <div className="text-xs text-[var(--ink-2)]">
          {pick(
            '断开远程通道，你的本机代码和 AI 登录状态不受影响',
            'Disconnects the remote tunnel without affecting local code or AI logins',
          )}
        </div>
      </button>

      <ConfirmDialog
        open={armed}
        tone="danger"
        title={pick(`确认解绑「${host.name}」？`, `Unlink "${host.name}"?`)}
        description={pick(
          '将断开远程通道并从列表移除该主机，你电脑上的代码、本地会话和 AI 登录状态均不受影响。',
          'This disconnects the remote tunnel and removes the host from your list. Local code, sessions, and AI logins remain untouched.',
        )}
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
          {pick('接入新主机', 'Add New Host')}
        </button>
        <button type="button" onClick={onClose} className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white">
          {pick('完成', 'Done')}
        </button>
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
            <div className="text-xs opacity-80">{pick('台主机', 'Hosts')}</div>
          </div>
          <div>
            <div className="text-xl font-bold tabular-nums">{agentCount}</div>
            <div className="text-xs opacity-80">{pick('个 Agent', 'Agents')}</div>
          </div>
          <div>
            <div className="text-xl font-bold tabular-nums">{skillCount}</div>
            <div className="text-xs opacity-80">{pick('个技能', 'Skills')}</div>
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

        {(!isSimple || !activeHost) && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenHost();
            }}
            className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--fill)]"
          >
            <div>
              <div className="font-medium">
                {activeHost ? pick('主机和终端', 'Hosts & Terminals') : pick('接入第一台电脑', 'Connect Your First Computer')}
              </div>
              <div className="text-xs text-[var(--ink-2)]">
                {activeHost
                  ? `${activeHost.name} · ${activeHost.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}`
                  : pick('生成配对码连接你的电脑', 'Generate a pair code to connect your computer')}
              </div>
            </div>
            <ChevronRight size={16} className="text-[var(--ink-3)]" />
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSkills();
          }}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--fill)]"
        >
          <div>
            <div className="font-medium">{pick('全局技能', 'Global Skills')}</div>
            <div className="text-xs text-[var(--ink-2)]">
              {pick('装一次，所有在线主机自动同步', 'Install once, synced automatically across online hosts')}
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
