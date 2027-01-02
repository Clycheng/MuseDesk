import { useEffect, useState } from 'react';
import { validateClientModelName } from '@/features/engines/engineModelHelpers';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { getCustomApiEngines, getFirstReadyEngine, getRolePreset, isBuiltinEngine, isEngineReady, normalizeAgentProfile, ROLE_PRESETS, toUIEngineKey } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import type { AgentProfile, EngineKey, Host, Skill, WorkspaceInfo } from '@/types/musedesk';

export interface CreateAgentModalProps {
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
  onCreate: (name: string, role: string, engine: EngineKey, workspacePath?: string, profile?: AgentProfile, model?: string) => boolean | void;
}

export function useCreateAgentForm(props: CreateAgentModalProps) {
  const {
    open, onClose, host, existingCount, workspaces = [], defaultWorkspacePath = '',
    wsStatus = 'connected', probingEngines = false, creating = false, uiMode = 'geek', onCreate,
  } = props;
  const { pick, locale } = useT();
  const isSimple = uiMode === 'simple';
  const langKey: 'zh' | 'en' = locale === 'zh-CN' ? 'zh' : 'en';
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
  const [model, setModel] = useState('');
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
      setModel('');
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
    if (!nameTouched) setName(langKey === 'en' ? nextPreset.defEn : nextPreset.defZh);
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
  const modelValid = validateClientModelName(model).ok;
  const canCreate = hostOnline && !probingEngines && logged && !creating && modelValid;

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

  const handleSubmit = () => {
    const finalRole = langKey === 'en' ? activePreset.labelEn : activePreset.labelZh;
    const finalName = name.trim() || activeDefaultName || `${finalRole}${existingCount + 1}`;
    const wsArg = workspacePath.trim() || undefined;
    const profArg = normalizeAgentProfile(profile);
    const cleanModel = model.trim();
    const ok = cleanModel
      ? onCreate(finalName, finalRole, resolvedEngine, wsArg, profArg, cleanModel)
      : onCreate(finalName, finalRole, resolvedEngine, wsArg, profArg);
    if (ok === true) setSubmitted(true);
    else if (ok === undefined) onClose();
  };

  return {
    pick, isSimple, langKey, isIsolatedTenant, hostOnline, isConnecting, logged, canCreate, buttonLabel,
    name, setName, setNameTouched, presetKey, activePreset, activeRoleLabel, activeDefaultName,
    officePresets, engineeringPresets, realWorkspaces,
    profile, setProfile, profileTouched, setProfileTouched, profileExpanded, setProfileExpanded,
    engine, setEngine, model, setModel, setEngineTouched, resolvedEngine, workspacePath, setWorkspacePath,
    presetSeed, handleSelectPreset, handleSubmit,
  };
}
