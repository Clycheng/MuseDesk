import { useEffect, useState } from 'react';
import { ChevronRight, Folder, FolderGit2, Loader2, Sparkles } from 'lucide-react';
import {
  getCustomApiEngines,
  getFirstReadyEngine,
  getRolePreset,
  isBuiltinEngine,
  isEngineReady,
  normalizeAgentProfile,
  ROLE_PRESETS,
  toUIEngineKey,
} from '@/lib/constants';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import { AgentAvatar } from '@/components/Avatar';
import { ModalShell } from '@/components/ModalShell';
import { CreateAgentEngineSection } from '@/features/agents/modals/CreateAgentEngineSection';
import { CreateAgentProfileSection } from '@/features/agents/modals/CreateAgentProfileSection';
import type { AgentProfile, EngineKey, Host, Skill, WorkspaceInfo } from '@/types/musedesk';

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

  const isIsolatedTenant = isIsolatedTenantHost(host);
  const firstTenantApiEngine = (): EngineKey | null => {
    const apis = getCustomApiEngines(host);
    const ready = apis.find((ce) => isEngineReady(host, ce.engine));
    return ready ? toUIEngineKey(ready.engine) : apis[0] ? toUIEngineKey(apis[0].engine) : null;
  };
  const preferred = (isIsolatedTenant ? firstTenantApiEngine() : getFirstReadyEngine(host)) || 'Antigravity';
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

  const activePreset = getRolePreset(presetKey) ?? defaultPreset;
  const activeRoleLabel = langKey === 'en' ? activePreset.labelEn : activePreset.labelZh;
  const activeDefaultName = langKey === 'en' ? activePreset.defEn : activePreset.defZh;
  const officePresets = ROLE_PRESETS.filter((p) => p.group === 'office');
  const engineeringPresets = ROLE_PRESETS.filter((p) => p.group === 'engineering');
  const realWorkspaces = workspaces.filter(
    (w) => w.id !== 'ws_shared' && w.rootPath && w.name !== 'Codex 任务区' && w.name !== 'Claude 临时工作区',
  );

  useEffect(() => {
    if (open) {
      const initialPreset = getRolePreset(uiMode === 'simple' ? 'daily-organizer' : 'frontend') ?? ROLE_PRESETS[0];
      setName('');
      setNameTouched(false);
      setPresetKey(initialPreset.key);
      setProfile(presetSeed(initialPreset.key));
      setProfileTouched(false);
      setProfileExpanded(false);
      setEngine((isIsolatedTenant ? firstTenantApiEngine() : getFirstReadyEngine(host)) || 'Antigravity');
      setEngineTouched(false);
      setWorkspacePath(defaultWorkspacePath || '__general__');
      setSubmitted(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || profileTouched) return;
    setProfile(presetSeed(presetKey));
  }, [langKey]);

  useEffect(() => {
    if (submitted && !creating && open) {
      setSubmitted(false);
      onClose();
    }
  }, [submitted, creating, open, onClose]);

  useEffect(() => {
    if (!open || !host || engineTouched) return;
    if (isIsolatedTenant) {
      const apiReady = firstTenantApiEngine();
      if (apiReady && apiReady !== engine) setEngine(apiReady);
      return;
    }
    if (!isEngineReady(host, engine)) {
      const firstReady = getFirstReadyEngine(host);
      if (firstReady) setEngine(firstReady);
    }
  }, [open, host, engine, engineTouched, isIsolatedTenant]);

  const hostId = host?.id;
  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  useEffect(() => {
    if (open && isIsolatedTenant && hostOnline && getCustomApiEngines(host).length === 0) {
      hostWS.send('engines.list', '', '', {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isIsolatedTenant, hostOnline, hostId]);

  const handleSelectPreset = (nextKey: string) => {
    const nextPreset = getRolePreset(nextKey);
    if (!nextPreset) return;
    setPresetKey(nextPreset.key);
    const nextDefName = langKey === 'en' ? nextPreset.defEn : nextPreset.defZh;
    if (!nameTouched) setName(nextDefName);
    if (!profileTouched) setProfile(presetSeed(nextPreset.key));
  };

  const tenantApiSet = isIsolatedTenant ? new Set(getCustomApiEngines(host).map((ce) => toUIEngineKey(ce.engine))) : null;
  const resolvedEngine: EngineKey = isIsolatedTenant
    ? tenantApiSet?.has(engine) ? engine : firstTenantApiEngine() || engine
    : isSimple
      ? isEngineReady(host, engine) ? engine : getFirstReadyEngine(host) || engine
      : engine;
  const logged = isIsolatedTenant
    ? Boolean(tenantApiSet?.has(resolvedEngine) && isEngineReady(host, resolvedEngine))
    : isEngineReady(host, resolvedEngine);
  const selectedIsBuiltin = isBuiltinEngine(resolvedEngine);
  const isConnecting = wsStatus === 'connecting' || wsStatus === 'reconnecting';
  const canCreate = hostOnline && !probingEngines && logged && !creating;

  const buttonLabel = creating
    ? pick(isSimple ? '入职中…' : '创建中…', isSimple ? 'Hiring…' : 'Creating…')
    : isConnecting
      ? pick('连接中…', 'Connecting…')
      : probingEngines
        ? pick(isSimple ? '准备中…' : '检测终端中…', isSimple ? 'Checking…' : 'Checking CLIs…')
        : !hostOnline
          ? pick(isSimple ? '电脑未在线' : '主机未在线', isSimple ? 'Computer offline' : 'Host offline')
          : !logged
            ? isSimple
              ? pick('AI 服务未就绪', 'AI service unavailable')
              : selectedIsBuiltin
                ? pick('该引擎未登录', 'Engine not logged in')
                : pick('该引擎未就绪', 'Engine unavailable')
            : pick(isSimple ? '立即上岗' : '创建', isSimple ? 'Start Working' : 'Create');

  return (
    <ModalShell open={open} wide onClose={creating ? () => {} : onClose}>
      <div className="flex flex-col items-center text-center">
        <AgentAvatar name={name.trim() || activeDefaultName || '?'} rawId={name.trim() || activeDefaultName || 'new-agent'} size={72} />
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">
          {isSimple ? pick('雇佣 AI 员工', 'Hire AI Employee') : pick('创建 Agent', 'Create Agent')}
        </h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          {isSimple
            ? pick('雇佣一位长期记住分工与红线的 AI 员工，随时单聊派活或拉进群协作。', 'Hire an AI employee who remembers duties and rules, ready for direct chat or group collaboration.')
            : pick('一个 Agent 就是一个长期对话，随时可拉进群或切引擎。', 'Each Agent is a persistent conversation you can invite into groups or switch engines anytime.')}
        </p>
      </div>

      {!isSimple && onOpenTalentStudio && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/75 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[var(--ink-2)]">
            <Sparkles size={13} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
            <span>{pick('想用精选员工或喂资料现场创生？', 'Want curated specialists or file-driven genesis?')}</span>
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
          {[
            { label: pick('泛办公', 'Office & General'), list: officePresets },
            { label: pick('研发与自定义', 'Engineering & Custom'), list: engineeringPresets },
          ].map((group) => (
            <div key={group.label}>
              <div className="mb-1.5 text-[11px] font-medium text-[var(--ink-3)]">{group.label}</div>
              <div className="flex flex-wrap gap-1.5">
                {group.list.map((p) => {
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
          ))}
        </div>

        <CreateAgentProfileSection
          profile={profile}
          profileTouched={profileTouched}
          profileExpanded={profileExpanded}
          setProfileExpanded={setProfileExpanded}
          onChangeProfile={(next) => {
            setProfile(next);
            setProfileTouched(true);
          }}
          onResetPreset={() => {
            setProfile(presetSeed(activePreset.key));
            setProfileTouched(false);
          }}
          activeRoleLabel={activeRoleLabel}
          canResetPreset={profileTouched && activePreset.key !== 'custom'}
          skills={skills}
          uiMode={uiMode}
        />

        {((!isSimple && !isIsolatedTenant) || realWorkspaces.length > 0) && (
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
              <span className="inline-flex items-center gap-1">
                {isSimple ? <Folder size={12} /> : <FolderGit2 size={12} />}
                {isSimple || isIsolatedTenant ? pick('关联工作空间（可选）', 'Workspace (optional)') : pick('项目工作目录（可选）', 'Workspace Folder (optional)')}
              </span>
              <span className="font-normal text-[var(--ink-3)]">{pick('纯聊/写方案可不绑定', 'Optional for general chat')}</span>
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
            {!isSimple && !isIsolatedTenant && (
              <input
                value={workspacePath === '__general__' ? '' : workspacePath}
                onChange={(e) => setWorkspacePath(e.target.value)}
                placeholder={pick('留空则使用干净通用目录（~/.musedesk/general），或填写任意本机项目路径', 'Leave blank for general folder (~/.musedesk/general), or enter any local path')}
                className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
              />
            )}
          </div>
        )}

        <CreateAgentEngineSection
          host={host}
          isSimple={isSimple}
          engine={engine}
          resolvedEngine={resolvedEngine}
          logged={logged}
          isConnecting={isConnecting}
          hostOnline={hostOnline}
          probingEngines={probingEngines}
          wsStatus={wsStatus}
          onSelectEngine={(next) => {
            setEngine(next);
            setEngineTouched(true);
          }}
          onSwitchToGeek={onSwitchToGeek}
          onOpenEngines={onOpenEngines}
          onRefreshEngines={onRefreshEngines}
        />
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
          data-testid="create-agent-submit-btn"
          disabled={!canCreate}
          onClick={() => {
            const finalRole = langKey === 'en' ? activePreset.labelEn : activePreset.labelZh;
            const finalName = name.trim() || activeDefaultName || `${finalRole}${existingCount + 1}`;
            const finalProfile = normalizeAgentProfile(profile);
            const ok = onCreate(finalName, finalRole, resolvedEngine, workspacePath.trim() || undefined, finalProfile);
            if (ok === true) setSubmitted(true);
            else if (ok === undefined) onClose();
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
