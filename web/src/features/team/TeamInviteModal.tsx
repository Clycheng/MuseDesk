import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';
import { TeamManagementModal } from './TeamManagementModal';

export interface TeamInviteModalProps {
  open: boolean;
  onClose: () => void;
  host: Host;
  workspaceId: string;
  workspaceName: string;
  workspaceColor: string;
  activeGroup?: Thread | null;
  scopedGroups: Thread[];
  workspaces?: WorkspaceInfo[];
  agents?: Agent[];
  threads?: Thread[];
  onOpenHub?: () => void;
}

export function TeamInviteModal(props: TeamInviteModalProps) {
  const { workspaces, agents = [], threads, scopedGroups, workspaceId, workspaceName, workspaceColor } = props;
  const fallbackWorkspaces: WorkspaceInfo[] = workspaces ?? [
    { id: workspaceId, name: workspaceName, rootPath: '', accentColor: workspaceColor, sessionCount: 0, docCount: 0, lastActiveAt: 0 },
  ];

  return (
    <TeamManagementModal
      open={props.open}
      onClose={props.onClose}
      host={props.host}
      workspaces={fallbackWorkspaces}
      workspaceId={workspaceId}
      workspaceName={workspaceName}
      workspaceColor={workspaceColor}
      agents={agents}
      threads={threads ?? scopedGroups}
      activeGroup={props.activeGroup}
      scopedGroups={scopedGroups}
      initialTab="members"
      onOpenHub={props.onOpenHub}
    />
  );
}
