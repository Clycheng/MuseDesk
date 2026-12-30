import type { Dispatch, RefObject, SetStateAction } from 'react';
import { Lock, Shield, Sparkles, Zap } from 'lucide-react';
import {
  getCustomApiEngines,
  getEngineInfo,
  getHostEngineList,
  getRolePreset,
  isBuiltinEngine,
  isClaudeCompatEngine,
  isEngineReady,
  isPluginCliEngine,
  isProfileEmpty,
  ROLE_PRESETS,
  toUIEngineKey,
} from '@/lib/constants';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { AgentProfileEditor } from '@/components/AgentProfileEditor';
import { isGeneralWorkspacePath } from '@/features/settings/drawers/settingsDrawerHelpers';
import { TrustedPartnersEditor } from '@/features/settings/drawers/TrustedPartnersEditor';
import type { Agent, AgentProfile, EngineKey, Host, Skill, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface AgentEditFormProps {
  host: Host;
  agents: Agent[];
  skills: Skill[];
  uiMode: UIMode;
  isSimple: boolean;
  nameInput: string;
  setNameInput: (v: string) => void;
  roleInput: string;
  setRoleInput: (v: string) => void;
  engineInput: EngineKey;
  setEngineInput: (v: EngineKey) => void;
  permInput: 'auto' | 'ask' | 'readonly';
  setPermInput: (v: 'auto' | 'ask' | 'readonly') => void;
  wsInput: string;
  setWsInput: (v: string) => void;
  profileDraft: AgentProfile;
  setProfileDraft: (v: AgentProfile) => void;
  trustedDraft: string[];
  setTrustedDraft: Dispatch<SetStateAction<string[]>>;
  partnerSearch: string;
  setPartnerSearch: (v: string) => void;
  normalizedDraftTrusted: string[];
  hostPartnerCandidates: Thread[];
  realWorkspaces: WorkspaceInfo[];
  currentPerm: 'auto' | 'ask' | 'readonly';
  canSetPermission: boolean;
  canSetWorkspace: boolean;
  profileEditorAnchorRef: RefObject<HTMLDivElement | null>;
  trustedPartnersAnchorRef: RefObject<HTMLDivElement | null>;
}

export function AgentEditForm({
  host,
  agents,
  skills,
  uiMode,
  isSimple,
  nameInput,
  setNameInput,
  roleInput,
  setRoleInput,
  engineInput,
  setEngineInput,
  permInput,
  setPermInput,
  wsInput,
  setWsInput,
  profileDraft,
  setProfileDraft,
  trustedDraft,
  setTrustedDraft,
  partnerSearch,
  setPartnerSearch,
  normalizedDraftTrusted,
  hostPartnerCandidates,
  realWorkspaces,
  currentPerm,
  canSetPermission,
  canSetWorkspace,
  profileEditorAnchorRef,
  trustedPartnersAnchorRef,
}: AgentEditFormProps) {
  const { pick, locale } = useT();
  const langKey = locale === 'zh-CN' ? 'zh' : 'en';
  const matchedRolePreset = getRolePreset(roleInput);
  const canFillRoleTemplate =
    isProfileEmpty(profileDraft) && Boolean(matchedRolePreset && matchedRolePreset.key !== 'custom');
  const isIsolatedTenant = isIsolatedTenantHost(host);
  const allEngines = isIsolatedTenant ? getCustomApiEngines(host) : getHostEngineList(host);
  const useTwoCol = allEngines.length >= 4;

  return (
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
          <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
            {isIsolatedTenant ? pick('主机代理 API 引擎', 'Host Proxy API Engine') : pick('AI 引擎', 'AI Engine')}
          </label>
          {allEngines.length === 0 && isIsolatedTenant ? (
            <div data-testid="agent-edit-no-api-engine-notice" className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              {pick('当前独立隔离区尚未分配可用的代理 API 引擎，请联系主机拥有者开启兼容 API 引擎。', 'No proxy API engine is enabled for this isolated workspace yet. Contact the host owner.')}
            </div>
          ) : (
            <div data-testid="agent-edit-engine-list" className={`grid ${useTwoCol ? 'grid-cols-2' : 'grid-cols-3'} gap-1 rounded-xl bg-[var(--surface-solid)] p-1`}>
              {allEngines.map((info) => {
                const uiKey = toUIEngineKey(info.engine);
                const ready = isEngineReady(host, info.engine);
                const isCustom = !isBuiltinEngine(info.engine);
                const selected = engineInput === uiKey;
                return (
                  <button
                    key={info.engine}
                    type="button"
                    data-testid={`agent-edit-engine-${info.engine}`}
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
                            : isClaudeCompatEngine(info)
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : isPluginCliEngine(info)
                                ? 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]'
                                : 'bg-[var(--fill)] text-[var(--ink-2)]'
                        }`}
                      >
                        {isClaudeCompatEngine(info) ? 'CC 直连' : isPluginCliEngine(info) ? 'CLI' : 'API'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          <p className="mt-1 text-[11px] text-[var(--ink-3)]">
            {pick('切换引擎后，之前的上下文和当前代码目录都会完整保留。', 'Switching engines preserves all conversation context and workspace.')}
          </p>
        </div>
      )}

      {!isSimple && canSetPermission && (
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

      {!isSimple && canSetWorkspace && (
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('工作目录', 'Workspace Directory')}</label>
          <div className="mb-1.5 flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setWsInput('__general__')}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                isGeneralWorkspacePath(wsInput)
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
          {!isIsolatedTenant && (
            <input
              data-testid="agent-edit-ws-path-input"
              value={wsInput === '__general__' ? '' : wsInput}
              onChange={(e) => setWsInput(e.target.value)}
              placeholder={pick('留空为通用目录，或输入项目绝对路径…', 'Leave blank for general workspace, or enter folder path…')}
              className="h-8.5 w-full rounded-xl bg-[var(--surface-solid)] px-2.5 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
          )}
        </div>
      )}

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
              ? pick(`按「${matchedRolePreset.labelZh}」填入参考名片`, `Fill "${matchedRolePreset.labelEn}" template`)
              : undefined
          }
        />
      </div>

      <TrustedPartnersEditor
        agents={agents}
        isSimple={isSimple}
        currentPerm={currentPerm}
        hostPartnerCandidates={hostPartnerCandidates}
        trustedDraft={trustedDraft}
        setTrustedDraft={setTrustedDraft}
        partnerSearch={partnerSearch}
        setPartnerSearch={setPartnerSearch}
        normalizedDraftTrusted={normalizedDraftTrusted}
        anchorRef={trustedPartnersAnchorRef}
      />
    </div>
  );
}
