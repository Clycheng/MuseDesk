import { AnimatePresence, motion } from 'framer-motion';
import { History, Plus, Server, UserPlus, Users } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import type { Host, User } from '@/types/musedesk';

export interface SidebarPlusActionMenuProps {
  user: User | null;
  activeHost: Host | null;
  isSimple: boolean;
  isNonOwner: boolean;
  plusOpen: boolean;
  onTogglePlusMenu: () => void;
  onClosePlusMenu: () => void;
  onOpenWizard: () => void;
  onOpenHireFlow: () => void;
  onOpenGroupModal: () => void;
  onOpenArchiveModal: () => void;
  onFlash: (msg: string) => void;
  pick: (zh: string, en: string) => string;
}

export function SidebarPlusActionMenu({
  user, activeHost, isSimple, isNonOwner, plusOpen,
  onTogglePlusMenu, onClosePlusMenu, onOpenWizard,
  onOpenHireFlow, onOpenGroupModal, onOpenArchiveModal, onFlash, pick,
}: SidebarPlusActionMenuProps) {
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => { if (user) onTogglePlusMenu(); }}
        className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-[0_6px_14px_-6px_var(--accent)] transition hover:brightness-110 active:scale-90"
        aria-label="创建"
      >
        <Plus size={17} className={`transition-transform duration-300 ${plusOpen ? 'rotate-45' : ''}`} />
      </button>

      <AnimatePresence>
        {plusOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: -4 }}
            transition={APPLE_SPRING}
            className="absolute top-full right-0 z-50 mt-2.5 w-[248px] rounded-2xl bg-[var(--surface-solid)] p-1.5 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.28)] ring-1 ring-black/8 dark:ring-white/10"
          >
            <button
              type="button"
              onClick={() => {
                onClosePlusMenu();
                if (!activeHost) {
                  onFlash(isSimple ? pick('请先接入你的电脑', 'Please connect your computer first') : '请先接入你的第一台主机');
                  onOpenWizard();
                  return;
                }
                onOpenHireFlow();
              }}
              className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
            >
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <UserPlus size={18} />
              </span>
              <div>
                <div className="text-sm font-semibold">
                  {isSimple ? pick('雇佣 AI 员工', 'Hire AI Employee') : pick('创建 Agent', 'Create Agent')}
                </div>
                <div className="text-xs text-[var(--ink-2)]">
                  {isSimple
                    ? pick('为团队添一位专注特定岗位的 AI 员工', 'Add a dedicated AI employee for a specific role')
                    : pick('一个 Agent 就是一个对话', 'Each Agent is a persistent conversation')}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onClosePlusMenu();
                if (!activeHost) {
                  onFlash(
                    isSimple
                      ? pick('请先接入你的电脑', 'Please connect your computer first')
                      : pick('请先接入你的第一台主机', 'Please connect your first computer'),
                  );
                  onOpenWizard();
                  return;
                }
                onOpenGroupModal();
              }}
              className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
            >
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <Users size={18} />
              </span>
              <div>
                <div className="text-sm font-semibold">{pick('发起群聊', 'New Group Chat')}</div>
                <div className="text-xs text-[var(--ink-2)]">
                  {isSimple
                    ? pick('拉几位成员进群，分工协作完成一件事', 'Bring team members together to collaborate on a task')
                    : pick('让几个 Agent 一起干活', 'Have multiple Agents work together')}
                </div>
              </div>
            </button>

            {!isSimple && !isNonOwner && (
              <button
                type="button"
                onClick={() => {
                  onClosePlusMenu();
                  if (!activeHost) {
                    onFlash('请先接入你的第一台主机');
                    onOpenWizard();
                    return;
                  }
                  onOpenArchiveModal();
                }}
                className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                  <History size={18} />
                </span>
                <div>
                  <div className="text-sm font-semibold">接管历史会话</div>
                  <div className="text-xs text-[var(--ink-2)]">导入本机 CC / Codex / Antigravity记录</div>
                </div>
              </button>
            )}

            {(!isSimple || !activeHost) && (
              <>
                <div className="my-1.5 h-px bg-[var(--sep)]" />
                <button
                  type="button"
                  onClick={() => { onClosePlusMenu(); onOpenWizard(); }}
                  className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
                >
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                    <Server size={18} />
                  </span>
                  <div>
                    <div className="text-sm font-semibold">
                      {isSimple ? pick('接入电脑', 'Connect Computer') : pick('接入主机', 'Connect Host')}
                    </div>
                    <div className="text-xs text-[var(--ink-2)]">
                      {pick('生成配对码连接你的电脑', 'Generate a pair code for your computer')}
                    </div>
                  </div>
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
