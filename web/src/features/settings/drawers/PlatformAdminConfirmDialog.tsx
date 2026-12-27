import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ShieldCheck } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { Agent } from '@/types/musedesk';

export function PlatformAdminConfirmDialog({
  open,
  dmAgent,
  existingAdmin,
  isSimple,
  onClose,
  onConfirm,
}: {
  open: boolean;
  dmAgent: Agent;
  existingAdmin: Agent | undefined;
  isSimple: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { pick } = useT();
  if (typeof document === 'undefined') return null;

  const isTransfer = Boolean(existingAdmin);
  const titleText = isTransfer
    ? isSimple
      ? pick(`将平台总管权限移交给「${dmAgent.name}」？`, `Transfer Platform Manager to "${dmAgent.name}"?`)
      : pick(`将平台秘书权限移交给「${dmAgent.name}」？`, `Transfer Platform Secretary to "${dmAgent.name}"?`)
    : isSimple
      ? pick(`授予「${dmAgent.name}」平台总管权限？`, `Grant Platform Manager to "${dmAgent.name}"?`)
      : pick(`授予「${dmAgent.name}」平台秘书权限？`, `Grant Platform Secretary to "${dmAgent.name}"?`);

  const descText =
    isTransfer && existingAdmin
      ? isSimple
        ? pick(
            `当前「${existingAdmin.name}」已是平台总管，建议每个账号只保留 1 位专职总管。确认后将自动收回「${existingAdmin.name}」的权限并授予「${dmAgent.name}」，不影响「${existingAdmin.name}」已有的聊天记录。`,
            `"${existingAdmin.name}" currently holds this role (one dedicated manager per account is recommended). Confirming revokes access from "${existingAdmin.name}" and grants it to "${dmAgent.name}" without touching chat history.`,
          )
        : pick(
            `当前「${existingAdmin.name}」已是平台秘书，建议每个账号只保留 1 位专职秘书。确认后将自动收回「${existingAdmin.name}」的权限并授予「${dmAgent.name}」，不影响「${existingAdmin.name}」已有的聊天记录。`,
            `"${existingAdmin.name}" currently holds this role (one dedicated secretary per account is recommended). Confirming revokes access from "${existingAdmin.name}" and grants it to "${dmAgent.name}" without touching chat history.`,
          )
      : isSimple
        ? pick(
            `开启后，你可以直接发消息让「${dmAgent.name}」帮你新建员工、配技能和拉项目群。每次创建前都会弹出汇总确认卡，由你批准才会执行；无法删除员工或群聊，也不会跨账号操作。`,
            `You can ask "${dmAgent.name}" to create employees, assign skills, and start project groups. Every batch shows a summary card for your approval first; deleting members/groups or crossing accounts is blocked.`,
          )
        : pick(
            `开启后，将为「${dmAgent.name}」开放只读查询与批量编排控制面工具。所有新建员工和群聊均需你点选汇总审批卡才会落库，严守单账号隔离、禁止提权与本机不可删审计。`,
            `Enables read-only inventory and batch orchestration tools for "${dmAgent.name}". All creations require your approval card and stay within single-account, non-escalation, and append-only audit guards.`,
          );

  const ctaText = isTransfer ? pick('确认移交', 'Transfer') : pick('确认开启', 'Enable');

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
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            data-testid="platform-admin-confirm-dialog"
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={APPLE_SPRING}
            className="w-full max-w-[380px] rounded-[24px] bg-[var(--surface-solid)] p-5 text-center shadow-[0_32px_70px_-16px_rgba(0,0,0,0.45)] ring-1 ring-black/8 dark:ring-white/12"
          >
            <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]">
              <ShieldCheck size={22} />
            </div>
            <h3 className="mt-3 text-[16px] font-bold tracking-tight text-[var(--ink)]">{titleText}</h3>
            <p className="mt-2 text-left text-xs leading-relaxed text-[var(--ink-2)]">{descText}</p>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="h-10 flex-1 rounded-full bg-[var(--fill)] text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
              >
                {pick('取消', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={onConfirm}
                className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-semibold text-white transition hover:brightness-110 dark:bg-[#0068d6]"
              >
                {ctaText}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
