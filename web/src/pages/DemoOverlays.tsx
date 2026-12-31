import type { Dispatch, SetStateAction } from 'react';
import { DiffDrawer, SettingsDrawer } from '@/components/Drawers';
import { CreateAgentModal, CreateGroupModal, SkillsModal } from '@/components/Modals';
import type { DemoDiffData } from './demoScenarioData';
import type { Agent, Host, Skill, Thread } from '@/types/musedesk';

export interface DemoOverlaysProps {
  host: Host;
  agents: Agent[];
  threads: Thread[];
  activeThread: Thread;
  skills: Skill[];
  diff: DemoDiffData;
  agentModal: boolean;
  groupModal: boolean;
  skillsModal: boolean;
  settingsOpen: boolean;
  diffOpen: boolean;
  onCloseAgentModal: () => void;
  onCloseGroupModal: () => void;
  onCloseSkillsModal: () => void;
  onCloseSettings: () => void;
  onCloseDiff: () => void;
  setAgents: Dispatch<SetStateAction<Agent[]>>;
  setThreads: Dispatch<SetStateAction<Thread[]>>;
  setSkills: Dispatch<SetStateAction<Skill[]>>;
  setActiveId: (id: string) => void;
  flash: (msg: string) => void;
  pick: (zh: string, en: string) => string;
}

export function DemoOverlays({
  host,
  agents,
  threads,
  activeThread,
  skills,
  diff,
  agentModal,
  groupModal,
  skillsModal,
  settingsOpen,
  diffOpen,
  onCloseAgentModal,
  onCloseGroupModal,
  onCloseSkillsModal,
  onCloseSettings,
  onCloseDiff,
  setAgents,
  setThreads,
  setSkills,
  setActiveId,
  flash,
  pick,
}: DemoOverlaysProps) {
  const defaultWorkspace = activeThread.workspace || '~/workspaces/demo';

  return (
    <>
      <CreateAgentModal
        open={agentModal}
        onClose={onCloseAgentModal}
        host={host}
        existingCount={agents.length}
        onCreate={(name, role, engine) => {
          const id = `a_${Date.now()}`;
          setAgents((prev) => [
            ...prev,
            { id, rawId: id, hostId: host.id, name, role, engine, grad: prev.length, workspace: defaultWorkspace, status: 'idle' },
          ]);
          setThreads((prev) => [
            ...prev,
            {
              id: `dm-${id}`,
              rawId: `dm-${id}`,
              hostId: host.id,
              type: 'dm',
              name: '',
              agentId: id,
              members: [],
              lead: '',
              workspace: defaultWorkspace,
              changes: 0,
              writer: null,
              typing: [],
              messages: [
                {
                  id: `w_${Date.now()}`,
                  from: id,
                  text: pick(`你好，我是${name}（${role} · ${engine}）。`, `Hi, I am ${name} (${role} · ${engine}).`),
                },
              ],
            },
          ]);
          setActiveId(`dm-${id}`);
          flash(pick(`${name} 已加入演示团队`, `${name} joined the demo workspace`));
        }}
      />

      <CreateGroupModal open={groupModal} onClose={onCloseGroupModal} agents={agents} onCreate={() => {}} />

      <SkillsModal
        open={skillsModal}
        onClose={onCloseSkillsModal}
        skills={skills}
        onInstall={async (src) => {
          const name = src.split('/').pop() || 'custom-skill';
          setSkills((prev) => [
            { name, description: pick(`来自 ${src}（体验模式）`, `From ${src} (demo mode)`), enabled: true },
            ...prev,
          ]);
          flash(pick(`已为体验团队启用 ${name}`, `Enabled ${name} in demo mode`));
          return true;
        }}
        onToggle={async (name, enabled) => {
          setSkills((prev) => prev.map((s) => (s.name === name ? { ...s, enabled } : s)));
        }}
      />

      <SettingsDrawer
        open={settingsOpen}
        onClose={onCloseSettings}
        host={host}
        thread={activeThread}
        agents={agents}
        threads={threads}
        onSwitchEngine={(_tid, aid, engine) => {
          setAgents((prev) => prev.map((a) => (a.id === aid ? { ...a, engine } : a)));
          flash(pick(`已切换为 ${engine}`, `Switched engine to ${engine}`));
        }}
        onGotoThread={(tid) => setActiveId(tid)}
        onUpdateGroup={() => flash(pick('体验模式下暂不修改群成员', 'Group roster is read-only in demo mode'))}
      />

      <DiffDrawer
        open={diffOpen}
        onClose={onCloseDiff}
        diff={{
          loading: false,
          branch: diff.branch,
          changedFiles: diff.changedFiles,
          diffText: diff.diffText,
        }}
        onCommit={() => {
          setThreads((prev) => prev.map((item) => (item.id === activeThread.id ? { ...item, changes: 0 } : item)));
          flash(pick('已归档本次产出文件', 'Archived deliverables'));
        }}
      />
    </>
  );
}
