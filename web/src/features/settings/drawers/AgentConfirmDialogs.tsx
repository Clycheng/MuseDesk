import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PlatformAdminConfirmDialog } from '@/features/settings/drawers/PlatformAdminConfirmDialog';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';

export interface AgentConfirmDialogsProps {
  thread: Thread;
  dmAgent: Agent;
  agents: Agent[];
  isSimple: boolean;
  confirmClear: boolean;
  setConfirmClear: (open: boolean) => void;
  confirmDelete: boolean;
  setConfirmDelete: (open: boolean) => void;
  confirmPlatformAdmin: boolean;
  setConfirmPlatformAdmin: (open: boolean) => void;
  onClearThread?: (threadId: string) => void;
  onDeleteAgent?: (agentId: string) => void;
  onSetPlatformAdmin?: (agentId: string, enabled: boolean) => void;
  onClose: () => void;
}

export function AgentConfirmDialogs({
  thread,
  dmAgent,
  agents,
  isSimple,
  confirmClear,
  setConfirmClear,
  confirmDelete,
  setConfirmDelete,
  confirmPlatformAdmin,
  setConfirmPlatformAdmin,
  onClearThread,
  onDeleteAgent,
  onSetPlatformAdmin,
  onClose,
}: AgentConfirmDialogsProps) {
  const { pick } = useT();

  return (
    <>
      <ConfirmDialog
        open={confirmClear}
        tone="warning"
        title={pick('确认清空当前对话？', 'Clear this conversation?')}
        description={
          isSimple
            ? pick('会清空这段对话重新开始，员工简历和你的本地文件不受影响。', 'Clears this conversation to start fresh; employee profile and local files stay untouched.')
            : pick('会清空这段对话重新开始，Agent 设置和本地代码都不会受影响。', 'Clears this conversation to start fresh; your Agent settings and local code stay intact.')
        }
        confirmLabel={pick('确认清空', 'Clear')}
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          onClearThread?.(thread.id);
          setConfirmClear(false);
          onClose();
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        tone="danger"
        title={
          isSimple
            ? pick(`确认移除「${dmAgent.name}」？`, `Remove "${dmAgent.name}"?`)
            : pick(`确认删除「${dmAgent.name}」？`, `Delete "${dmAgent.name}"?`)
        }
        description={
          isSimple
            ? pick('仅移除这位员工和单聊记录，你的本地文件不受影响。', 'Removes only this employee and chat. Your local files stay untouched.')
            : pick('只移除这个联系人和单聊记录，不会删除本地代码仓库和原终端的历史记录。', 'Removes only this Agent contact and thread. Your local code and terminal history stay intact.')
        }
        confirmLabel={isSimple ? pick('确认移除', 'Remove') : pick('确认删除', 'Delete')}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          onDeleteAgent?.(dmAgent.id);
          setConfirmDelete(false);
          onClose();
        }}
      />

      <PlatformAdminConfirmDialog
        open={confirmPlatformAdmin}
        dmAgent={dmAgent}
        existingAdmin={agents.find((a) => a.hostId === dmAgent.hostId && a.id !== dmAgent.id && a.isPlatformAdmin)}
        isSimple={isSimple}
        onClose={() => setConfirmPlatformAdmin(false)}
        onConfirm={() => {
          onSetPlatformAdmin?.(dmAgent.id, true);
          setConfirmPlatformAdmin(false);
        }}
      />
    </>
  );
}
