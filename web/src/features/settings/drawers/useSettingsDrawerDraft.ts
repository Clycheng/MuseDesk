import { useEffect, useRef, useState } from 'react';
import { validateClientModelName } from '@/features/engines/engineModelHelpers';
import { normalizeAgentProfile } from '@/lib/constants';
import type { UIMode } from '@/lib/uiMode';
import {
  cloneDraftProfile,
  computeHasProfileChanges,
  computeTrustedRelayState,
  filterRealWorkspaces,
  isGeneralWorkspacePath,
} from '@/features/settings/drawers/settingsDrawerHelpers';
import type { Agent, AgentProfile, EngineKey, Host, Skill, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface SettingsDrawerProps {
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
  onSwitchEngine: (threadId: string, agentId: string, engine: EngineKey, model?: string) => void;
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
  onSetGroupRelayLimit?: (threadId: string, maxTurns: 8 | 15 | 30 | -1) => void;
  onShareEmployee?: (agent: Agent) => void;
}

export function useSettingsDrawerDraft(props: SettingsDrawerProps) {
  const {
    open, host, thread, agents, threads, workspaces = [], initialEditProfile = false, uiMode = 'geek',
    onSwitchEngine, onSetPermission, onSetWorkspace, onUpdateProfile,
  } = props;
  const isDm = thread?.type === 'dm';
  const isSimple = uiMode === 'simple';
  const dmAgent = isDm && thread ? agents.find((a) => a.id === thread.agentId) : undefined;

  const [wsInput, setWsInput] = useState(dmAgent?.workspace || '');
  const [nameInput, setNameInput] = useState(dmAgent?.name || '');
  const [roleInput, setRoleInput] = useState(dmAgent?.role || '');
  const [engineInput, setEngineInput] = useState<EngineKey>(dmAgent?.engine || 'Antigravity');
  const [modelInput, setModelInput] = useState(dmAgent?.model || '');
  const [permInput, setPermInput] = useState<'auto' | 'ask' | 'readonly'>(dmAgent?.permissionMode ?? 'auto');
  const [profileDraft, setProfileDraft] = useState<AgentProfile>(() => cloneDraftProfile(dmAgent?.profile));
  const [trustedDraft, setTrustedDraft] = useState<string[]>(() => [...(dmAgent?.trustedRelayTargets ?? [])]);
  const [partnerSearch, setPartnerSearch] = useState('');
  const [editingProfile, setEditingProfile] = useState(() => Boolean(open && dmAgent && initialEditProfile));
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
    setModelInput(agent.model || '');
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
    if (initSessionKeyRef.current === sessionKey) return;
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

  const hostAgents = host ? agents.filter((a) => a.hostId === host.id) : [];
  const hostPartnerCandidates = host && thread ? threads.filter((t) => t.hostId === host.id && t.id !== thread.id) : [];
  const { normalizedDraftTrusted, hasStaleSavedTrusted, trustedChanged, activeTrustedThreads } =
    computeTrustedRelayState(dmAgent, trustedDraft, hostPartnerCandidates);
  const realWorkspaces = filterRealWorkspaces(workspaces);
  const currentPerm = dmAgent?.permissionMode ?? 'auto';
  const { profileChanged, hasProfileChanges } = computeHasProfileChanges({
    dmAgent, isSimple, nameInput, roleInput, engineInput, modelInput, permInput, wsInput, profileDraft, trustedChanged,
  });
  const modelValid = validateClientModelName(modelInput).ok;

  const resetProfileDraft = () => {
    if (!dmAgent) return;
    syncDraftFromAgent(dmAgent);
    setEditingProfile(false);
  };

  const enterProfileEdit = (scrollTarget: false | 'profile' | 'partners' = false) => {
    if (dmAgent) syncDraftFromAgent(dmAgent);
    setEditingProfile(true);
    if (scrollTarget === 'profile') {
      window.setTimeout(() => profileEditorAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    } else if (scrollTarget === 'partners') {
      window.setTimeout(() => trustedPartnersAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }
  };

  const handleSaveProfile = () => {
    if (!thread || !dmAgent || !nameInput.trim() || !hasProfileChanges || !modelValid) return;
    const shouldPersistTrusted = trustedChanged || hasStaleSavedTrusted;
    if (nameInput.trim() !== dmAgent.name || roleInput.trim() !== dmAgent.role || profileChanged || trustedChanged) {
      onUpdateProfile?.(
        dmAgent.id, nameInput.trim(), roleInput.trim() || dmAgent.role,
        profileChanged ? (normalizeAgentProfile(profileDraft) ?? null) : undefined,
        profileChanged, shouldPersistTrusted ? normalizedDraftTrusted : undefined, shouldPersistTrusted,
      );
    }
    if (!isSimple) {
      const nextModel = modelInput.trim();
      if (engineInput !== dmAgent.engine || nextModel !== (dmAgent.model || '')) {
        onSwitchEngine(thread.id, dmAgent.id, engineInput, nextModel);
      }
      if (onSetPermission && permInput !== currentPerm) onSetPermission(dmAgent.id, permInput);
      const nextWs = wsInput.trim() || '__general__';
      if (onSetWorkspace && nextWs !== dmAgent.workspace && !(nextWs === '__general__' && isGeneralWorkspacePath(dmAgent.workspace))) {
        onSetWorkspace(dmAgent.id, nextWs);
      }
    }
    setEditingProfile(false);
  };

  return {
    isDm, isSimple, dmAgent, hostAgents, hostPartnerCandidates,
    normalizedDraftTrusted, activeTrustedThreads, realWorkspaces, currentPerm, hasProfileChanges, modelValid,
    wsInput, setWsInput, nameInput, setNameInput, roleInput, setRoleInput,
    engineInput, setEngineInput: (next: EngineKey) => { setEngineInput(next); setModelInput(next === dmAgent?.engine ? dmAgent?.model || '' : ''); },
    modelInput, setModelInput, permInput, setPermInput, profileDraft, setProfileDraft,
    trustedDraft, setTrustedDraft, partnerSearch, setPartnerSearch,
    editingProfile, groupNameInput, setGroupNameInput, editingGroupName, setEditingGroupName,
    confirmClear, setConfirmClear, confirmDelete, setConfirmDelete, confirmPlatformAdmin, setConfirmPlatformAdmin,
    profileEditorAnchorRef, trustedPartnersAnchorRef,
    resetProfileDraft, enterProfileEdit, handleSaveProfile,
  };
}
