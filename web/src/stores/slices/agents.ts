import { getEngineDisplayName, normalizeAgentProfile, toBackendEngineId } from '@/lib/constants';
import { useI18nStore } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import { fetchEngineModelsAction } from '@/stores/slices/engineModelsAction';
import { scopedThreadKey, stripHostScope } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type AgentsSlice = Pick<
  WorkspaceStore,
  | 'createAgent'
  | 'switchAgentEngine'
  | 'fetchEngineModels'
  | 'setAgentPermission'
  | 'setAgentWorkspace'
  | 'setAgentPlatformAdmin'
  | 'updateAgentProfile'
  | 'deleteAgent'
>;

export function createAgentsSlice(set: StoreSet, get: StoreGet): AgentsSlice {
  return {
    createAgent: (name, role, engine, workspacePath, profile, greeting, model) => {
      const normalizedProfile = normalizeAgentProfile(profile);
      const cleanGreeting = typeof greeting === 'string' ? greeting.trim() : '';
      const cleanModel = typeof model === 'string' ? model.trim() : '';
      const ok = hostWS.send('agent.create', '', '', {
        name,
        role,
        engine: toBackendEngineId(engine) || 'antigravity',
        ...(cleanModel ? { model: cleanModel } : {}),
        ...(workspacePath ? { workspacePath } : {}),
        ...(normalizedProfile ? { profile: normalizedProfile } : {}),
        ...(cleanGreeting ? { greeting: cleanGreeting } : {}),
      });
      if (!ok) {
        get().flash('主机当前未在线，无法创建员工');
        return false;
      }
      set({ creatingAgent: true });
      window.setTimeout(() => {
        if (get().creatingAgent) set({ creatingAgent: false });
      }, 8000);
      get().flash(`正在准备 ${name}…`);
      return true;
    },

    switchAgentEngine: (threadId, agentId, engine, model) => {
      const a = get().agents.find((x) => x.id === agentId);
      const t = get().threads.find((x) => x.id === threadId);
      const cleanModel = model !== undefined ? model.trim() : undefined;
      const modelChanged = cleanModel !== undefined && cleanModel !== (a?.model || '');
      if (!a || !t || (a.engine === engine && !modelChanged)) return;
      const host = get().hosts.find((h) => h.id === a.hostId) ?? null;
      const displayName = getEngineDisplayName(host, engine);
      const label = cleanModel ? `${displayName} (${cleanModel})` : displayName;
      hostWS.send('agent.switchEngine', t.rawId || t.id, a.rawId, {
        agentId: a.rawId,
        engine: toBackendEngineId(engine) || 'antigravity',
        ...(cleanModel !== undefined ? { model: cleanModel } : {}),
      });
      set({
        agents: get().agents.map((x) =>
          x.id === agentId
            ? {
                ...x,
                engine,
                ...(cleanModel !== undefined
                  ? { model: cleanModel || undefined }
                  : x.engine !== engine
                    ? { model: undefined }
                    : {}),
              }
            : x,
        ),
        threads: get().threads.map((x) =>
          x.id === threadId
            ? {
                ...x,
                messages: [
                  ...x.messages,
                  { id: `sys_${Date.now()}`, from: 'system', text: `${a.name} 换成了 ${label}，历史上下文与共享文档已保留` },
                ],
              }
            : x,
        ),
      });
      get().flash(`${a.name} 换成了 ${label}`);
    },

    fetchEngineModels: (req) => fetchEngineModelsAction(req),

    setAgentPermission: (agentId, mode) => {
      const a = get().agents.find((x) => x.id === agentId);
      if (!a) return;
      hostWS.send('agent.setPermission', '', a.rawId, { agentId: a.rawId, permissionMode: mode });
      set({
        agents: get().agents.map((x) => (x.id === agentId ? { ...x, permissionMode: mode } : x)),
      });
      get().flash(
        mode === 'auto'
          ? `${a.name} 已切为自动执行（免审批）`
          : mode === 'readonly'
            ? `${a.name} 已切为只读模式`
            : `${a.name} 已切为手动审批`,
      );
    },

    setAgentWorkspace: (agentId, workspacePath) => {
      const a = get().agents.find((x) => x.id === agentId);
      const trimmed = workspacePath.trim();
      if (!a || !trimmed) return;
      hostWS.send('agent.setWorkspace', '', a.rawId, { agentId: a.rawId, workspacePath: trimmed });
      set({
        agents: get().agents.map((x) => (x.id === agentId ? { ...x, workspace: trimmed } : x)),
        threads: get().threads.map((t) => (t.agentId === agentId ? { ...t, workspace: trimmed } : t)),
      });
      get().flash(`已将 ${a.name} 的工作目录切换到 ${trimmed}`);
    },

    setAgentPlatformAdmin: (agentId, enabled, uiMode = 'geek') => {
      const a = get().agents.find((x) => x.id === agentId);
      if (!a) return;
      hostWS.send('agent.setPlatformAdmin', '', a.rawId, { agentId: a.rawId, enabled });
      set({
        agents: get().agents.map((x) => {
          if (x.hostId !== a.hostId) return x;
          if (x.id === agentId) return { ...x, isPlatformAdmin: enabled };
          if (enabled && x.isPlatformAdmin) return { ...x, isPlatformAdmin: false };
          return x;
        }),
      });
      if (!enabled) {
        const isZh = useI18nStore.getState().locale === 'zh-CN';
        const isSimple = uiMode === 'simple';
        get().flash(
          isZh
            ? isSimple
              ? `已收回「${a.name}」的平台总管权限`
              : `已收回「${a.name}」的平台秘书权限`
            : isSimple
              ? `Platform Manager revoked from "${a.name}"`
              : `Platform Secretary revoked from "${a.name}"`,
        );
      }
    },

    updateAgentProfile: (
      agentId,
      name,
      role,
      profile,
      includeProfile = false,
      trustedRelayTargets,
      includeTrustedRelayTargets = false,
      model,
      includeModel = false,
    ) => {
      const a = get().agents.find((x) => x.id === agentId);
      const cleanName = name.trim();
      const cleanRole = role.trim();
      const cleanModel = typeof model === 'string' ? model.trim() : '';
      if (!a || (!cleanName && !cleanRole && !includeProfile && !includeTrustedRelayTargets && !includeModel)) return;
      const normalizedProfile = includeProfile ? normalizeAgentProfile(profile) : undefined;
      const selfRawDM = `dm-${a.rawId}`;
      const nextRawTrusted = includeTrustedRelayTargets
        ? Array.from(
            new Set(
              (trustedRelayTargets ?? [])
                .map((tid) => stripHostScope(a.hostId, tid))
                .filter((tid) => tid !== '' && tid !== selfRawDM),
            ),
          )
        : undefined;
      const nextScopedTrusted = nextRawTrusted
        ? nextRawTrusted.map((rawTid) => scopedThreadKey(a.hostId, rawTid))
        : undefined;
      const payload: Record<string, unknown> = {
        agentId: a.rawId,
        name: cleanName || a.name,
        role: cleanRole || a.role,
      };
      if (includeProfile) payload.profile = normalizedProfile ?? null;
      if (includeTrustedRelayTargets && nextRawTrusted) payload.trustedRelayTargets = nextRawTrusted;
      if (includeModel) payload.model = cleanModel;
      hostWS.send('agent.update', '', a.rawId, payload);
      set({
        agents: get().agents.map((x) =>
          x.id === agentId
            ? {
                ...x,
                name: cleanName || x.name,
                role: cleanRole || x.role,
                ...(includeProfile ? { profile: normalizedProfile } : {}),
                ...(includeTrustedRelayTargets ? { trustedRelayTargets: nextScopedTrusted } : {}),
                ...(includeModel ? { model: cleanModel || undefined } : {}),
              }
            : x,
        ),
      });
      get().flash(`已更新 ${cleanName || a.name} 的信息`);
    },

    deleteAgent: (agentId) => {
      const a = get().agents.find((x) => x.id === agentId);
      if (!a) return;
      hostWS.send('agent.delete', '', a.rawId, { agentId: a.rawId });
      const remainingAgents = get().agents.filter((x) => x.id !== agentId);
      const remainingThreads = get()
        .threads.filter((t) => !(t.type === 'dm' && t.agentId === agentId))
        .map((t) => (t.type === 'group' ? { ...t, members: t.members.filter((m) => m !== agentId) } : t));
      const curActive = get().activeThreadId;
      const stillExists = remainingThreads.some((t) => t.id === curActive);
      set({
        agents: remainingAgents,
        threads: remainingThreads,
        activeThreadId: stillExists ? curActive : remainingThreads.find((t) => t.hostId === a.hostId)?.id ?? null,
      });
      get().flash(`已删除 ${a.name}`);
    },
  };
}
