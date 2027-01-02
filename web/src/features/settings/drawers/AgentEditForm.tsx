import type { Dispatch, RefObject, SetStateAction } from 'react';
import { Sparkles } from 'lucide-react';
import { AgentProfileEditor } from '@/components/AgentProfileEditor';
import {
  renderAgentEditEngineSection,
  renderAgentEditPermissionSection,
  renderAgentEditWorkspaceSection,
} from '@/features/settings/drawers/AgentEditFormSections';
import { TrustedPartnersEditor } from '@/features/settings/drawers/TrustedPartnersEditor';
import { getRolePreset, isProfileEmpty, ROLE_PRESETS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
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
  modelInput?: string;
  setModelInput?: (v: string) => void;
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

export function AgentEditForm(props: AgentEditFormProps) {
  const {
    host, agents, skills, uiMode, isSimple, nameInput, setNameInput, roleInput, setRoleInput,
    engineInput, setEngineInput, modelInput, setModelInput, permInput, setPermInput, wsInput, setWsInput, profileDraft,
    setProfileDraft, trustedDraft, setTrustedDraft, partnerSearch, setPartnerSearch,
    normalizedDraftTrusted, hostPartnerCandidates, realWorkspaces, currentPerm, canSetPermission,
    canSetWorkspace, profileEditorAnchorRef, trustedPartnersAnchorRef,
  } = props;
  const { pick, locale } = useT();
  const langKey = locale === 'zh-CN' ? 'zh' : 'en';
  const matchedRolePreset = getRolePreset(roleInput);
  const canFillRoleTemplate =
    isProfileEmpty(profileDraft) && Boolean(matchedRolePreset && matchedRolePreset.key !== 'custom');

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
                  activeChip ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                {lbl}
              </button>
            );
          })}
        </div>
      </div>

      {!isSimple && renderAgentEditEngineSection({ host, engineInput, setEngineInput, modelInput, setModelInput, pick })}
      {!isSimple && canSetPermission && renderAgentEditPermissionSection({ host, engineInput, permInput, setPermInput, pick })}
      {!isSimple && canSetWorkspace && renderAgentEditWorkspaceSection({ host, wsInput, setWsInput, realWorkspaces, pick })}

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
