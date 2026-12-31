import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Layers, Plus } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import type { Agent, Host, Skill, Thread } from '@/types/musedesk';

export interface DemoSidebarProps {
  isZh: boolean;
  host: Host;
  agents: Agent[];
  threads: Thread[];
  skills: Skill[];
  activeId: string;
  agentById: (id: string) => Agent | undefined;
  onSelectThread: (id: string) => void;
  onOpenAgentModal: () => void;
  onOpenSkillsModal: () => void;
  t: (key: string) => string;
  pick: (zh: string, en: string) => string;
}

export function DemoSidebar({
  isZh,
  host,
  agents,
  threads,
  skills,
  activeId,
  agentById,
  onSelectThread,
  onOpenAgentModal,
  onOpenSkillsModal,
  t,
  pick,
}: DemoSidebarProps) {
  return (
    <aside className="hidden flex-col overflow-x-hidden border-r border-[var(--sep)] bg-[var(--sidebar)] backdrop-blur-2xl md:flex">
      <div className="flex items-center justify-between px-4.5 pt-5 pb-3.5">
        <div>
          <Link to={isZh ? '/zh' : '/'} className="inline-flex items-center gap-2.5" title={pick('返回 MuseDesk 官网', 'Back to MuseDesk')}>
            <img src="/logo.svg" alt="" width={34} height={34} className="rounded-[9px]" />
            <span className="text-[22px] font-bold tracking-tight">MuseDesk</span>
            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
              {isZh ? '体验' : 'Demo'}
            </span>
          </Link>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-[var(--ink-2)]">
            <span className="h-2 w-2 rounded-full bg-[#34c759]" />
            {host.name}
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenAgentModal}
          className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--accent)] text-white"
          aria-label={pick('新建 AI 成员', 'Create AI member')}
        >
          <Plus size={17} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.groups')}</div>
        {threads
          .filter((item) => item.type === 'group')
          .map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectThread(item.id)}
              className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left ${activeId === item.id ? 'text-white' : 'hover:bg-[var(--fill-2)]'}`}
            >
              {activeId === item.id && <motion.span layoutId="demo-hl" transition={APPLE_SPRING} className="absolute inset-0 rounded-2xl bg-[var(--accent)]" />}
              <span className="relative z-10">
                <GroupAvatar threadId={item.id} members={item.members.map((id) => agentById(id)).filter(Boolean) as Agent[]} fallbackName={item.name} size={42} />
              </span>
              <span className="relative z-10 min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold">{item.name}</span>
                <span className={`block truncate text-xs ${activeId === item.id ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>
                  {pick(`${item.members.length} 位成员 · 独立项目空间`, `${item.members.length} members · isolated space`)}
                </span>
              </span>
            </button>
          ))}

        <div className="px-3 pt-4 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{pick('AI 团队成员', 'AI Team')}</div>
        {agents.map((a) => {
          const dmId = `dm-${a.id}`;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => onSelectThread(dmId)}
              className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left ${activeId === dmId ? 'text-white' : 'hover:bg-[var(--fill-2)]'}`}
            >
              {activeId === dmId && <motion.span layoutId="demo-hl" transition={APPLE_SPRING} className="absolute inset-0 rounded-2xl bg-[var(--accent)]" />}
              <span className="relative z-10">
                <AgentAvatar name={a.name} grad={a.grad} size={42} status={a.status} />
              </span>
              <span className="relative z-10 min-w-0 flex-1">
                <span className="flex justify-between text-[14.5px] font-semibold">
                  <span className="truncate">{a.name}</span>
                  <span className={`text-xs ${activeId === dmId ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>{a.engine}</span>
                </span>
                <span className={`block truncate text-xs ${activeId === dmId ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>
                  {a.status === 'waiting' ? pick('等你拍板', 'Needs sign-off') : a.role}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex gap-2 border-t border-[var(--sep)] p-3">
        <button
          type="button"
          onClick={onOpenSkillsModal}
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl bg-[var(--fill-2)] px-2.5 text-[13px] font-medium whitespace-nowrap hover:bg-[var(--fill)]"
        >
          <Layers size={15} className="shrink-0 text-[var(--accent)]" />
          <span className="min-w-0 truncate">{t('wb.skills')}</span>
          <span className="ml-auto shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[11px]">
            {skills.filter((s) => s.enabled).length}
          </span>
        </button>
      </div>
    </aside>
  );
}
