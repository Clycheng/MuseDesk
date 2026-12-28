import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowUp, Check, Copy, FileDiff, Layers, MoreHorizontal, Plus } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { AgentAvatar, EnginePill, GroupAvatar } from '@/components/Avatar';
import { DynamicIsland } from '@/components/DynamicIsland';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { CreateAgentModal, CreateGroupModal, SkillsModal } from '@/components/Modals';
import { DiffDrawer, SettingsDrawer } from '@/components/Drawers';
import { getDemoScenarioSeed } from './demoScenarioData';
import type { ShowcaseTabId } from '@/components/landing/showcaseData';
import { useT } from '@/lib/i18n';
import type { Agent, EngineKey, Host, Skill, Thread } from '@/types/musedesk';

export function DemoPage() {
  const { t, pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const [scenario, setScenario] = useState<ShowcaseTabId>('business');
  const seed = useMemo(() => getDemoScenarioSeed(scenario, isZh), [scenario, isZh]);

  const [host, setHost] = useState<Host>(seed.host);
  const [agents, setAgents] = useState<Agent[]>(seed.agents);
  const [threads, setThreads] = useState<Thread[]>(seed.threads);
  const [skills, setSkills] = useState<Skill[]>(seed.skills);
  const [activeId, setActiveId] = useState('g1');
  const [input, setInput] = useState('');
  const [flashText, setFlashText] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const [agentModal, setAgentModal] = useState(false);
  const [groupModal, setGroupModal] = useState(false);
  const [skillsModal, setSkillsModal] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setHost(seed.host);
    setAgents(seed.agents);
    setThreads(seed.threads);
    setSkills(seed.skills);
    setActiveId('g1');
    setCopiedMsgId(null);
  }, [seed]);

  useEffect(() => {
    document.title = pick('MuseDesk 30 秒交互体验', 'MuseDesk Interactive Demo');
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, [pick]);

  const flash = (msg: string) => {
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    setFlashText(msg);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashText(null);
      flashTimerRef.current = null;
    }, 2400);
  };

  const activeThread = threads.find((item) => item.id === activeId) ?? threads[0];
  const agentById = (id: string) => agents.find((a) => a.id === id);

  const handleSend = () => {
    const text = input.trim();
    if (!text) return;
    setInput('');
    const targetThreadId = activeThread.id;
    const responder = activeThread.type === 'dm' ? activeThread.agentId : activeThread.lead;
    setThreads((prev) =>
      prev.map((item) =>
        item.id === targetThreadId
          ? { ...item, messages: [...item.messages, { id: `u_${Date.now()}`, from: 'user', text }] }
          : item,
      ),
    );
    window.setTimeout(() => {
      setThreads((prev) =>
        prev.map((item) =>
          item.id === targetThreadId
            ? {
                ...item,
                changes: item.changes + 1,
                messages: [
                  ...item.messages,
                  {
                    id: `r_${Date.now()}`,
                    from: responder,
                    steps: pick('已整理演示结果并同步本空间上下文', 'Synced demo reply to current workspace'),
                    text: pick(
                      `收到！「${text}」已整理完成（当前为免注册体验环境，进入工作台即可免费连接你的本机 AI）。`,
                      `Got it! Processed "${text}" in demo mode — open the workbench to connect your own machine for free.`,
                    ),
                  },
                ],
              }
            : item,
        ),
      );
    }, 650);
  };

  const handleApprove = (idx: number, allow: boolean) => {
    setAgents((prev) => prev.map((a) => (a.id === 'a2' ? { ...a, status: 'idle' } : a)));
    setThreads((prev) =>
      prev.map((item) =>
        item.id === activeThread.id
          ? {
              ...item,
              messages: [
                ...item.messages.map((m, i) =>
                  i === idx && m.approval ? { ...m, approval: { ...m.approval, done: true } } : m,
                ),
                {
                  id: `ap_${Date.now()}`,
                  from: 'a2',
                  steps: allow ? seed.approvalMeta.approvedSteps : undefined,
                  text: allow ? seed.approvalMeta.approvedText : seed.approvalMeta.rejectedText,
                },
              ],
            }
          : item,
      ),
    );
    flash(allow ? pick('已拍板定稿并输出成品', 'Approved and finalized') : pick('已退回修改', 'Returned for revision'));
  };

  const handleSwapEngine = (from: EngineKey, to: EngineKey) => {
    setAgents((prev) => prev.map((a) => (a.engine === from ? { ...a, engine: to } : a)));
    setHost((h) => ({ ...h }));
    flash(pick(`已将使用 ${from} 的成员切换为 ${to}`, `Switched ${from} members to ${to}`));
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    const ok = await copyTextWithFallback(text);
    if (!ok) return;
    setCopiedMsgId(msgId);
    flash(pick('已复制定稿内容', 'Copied final deliverable'));
    window.setTimeout(() => setCopiedMsgId(null), 1800);
  };

  return (
    <div className="relative grid h-screen grid-cols-1 overflow-hidden bg-[var(--bg)] text-[var(--ink)] md:grid-cols-[300px_minmax(0,1fr)]">
      <aside className="hidden flex-col overflow-x-hidden border-r border-[var(--sep)] bg-[var(--sidebar)] backdrop-blur-2xl md:flex">
        <div className="flex items-center justify-between px-4.5 pt-5 pb-3.5">
          <div>
            <Link to="/" className="inline-flex items-center gap-2.5" title="返回 MuseDesk 官网">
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
            onClick={() => setAgentModal(true)}
            className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--accent)] text-white"
            aria-label={pick('新建 AI 成员', 'Create AI member')}
          >
            <Plus size={17} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3">
          <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.groups')}</div>
          {threads.filter((item) => item.type === 'group').map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveId(item.id)}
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
                onClick={() => setActiveId(dmId)}
                className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left ${activeId === dmId ? 'text-white' : 'hover:bg-[var(--fill-2)]'}`}
              >
                {activeId === dmId && <motion.span layoutId="demo-hl" transition={APPLE_SPRING} className="absolute inset-0 rounded-2xl bg-[var(--accent)]" />}
                <span className="relative z-10"><AgentAvatar name={a.name} grad={a.grad} size={42} status={a.status} /></span>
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
            onClick={() => setSkillsModal(true)}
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

      <main className="relative flex min-h-0 min-w-0 flex-col">
        <header className="relative z-30 flex h-16 shrink-0 items-center gap-2 border-b border-[var(--sep)] bg-[var(--surface)] px-3 backdrop-blur-2xl sm:gap-3 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="shrink-0">
              {activeThread.type === 'group' ? (
                <GroupAvatar
                  threadId={activeThread.id}
                  members={activeThread.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                  fallbackName={activeThread.name}
                  size={34}
                />
              ) : (
                <AgentAvatar
                  name={agentById(activeThread.agentId)?.name || 'A'}
                  grad={agentById(activeThread.agentId)?.grad || 0}
                  size={34}
                />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold">
                {activeThread.type === 'group' ? activeThread.name : agentById(activeThread.agentId)?.name}
              </div>
              <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
                {activeThread.type === 'group'
                  ? pick(`${activeThread.members.length} 位成员 · 独立空间协作`, `${activeThread.members.length} members · isolated workspace`)
                  : `${agentById(activeThread.agentId)?.role} · ${agentById(activeThread.agentId)?.engine}`}
              </div>
            </div>
          </div>

          {/* Lightweight Scenario Switcher (Default: Business & Content; Optional: Engineering) */}
          <div
            role="tablist"
            aria-label={pick('切换体验场景', 'Switch demo scenario')}
            className="hidden items-center gap-1 rounded-full bg-[var(--fill-2)] p-0.5 lg:inline-flex"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scenario === 'business'}
              data-track="cta_showcase_tab_a"
              onClick={() => setScenario('business')}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                scenario === 'business' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {pick('商业决策与内容组', 'Business & Content')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scenario === 'engineering'}
              data-track="cta_showcase_tab_b"
              onClick={() => setScenario('engineering')}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                scenario === 'engineering' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {pick('研发交付示例', 'Engineering Example')}
            </button>
          </div>

          <DynamicIsland authenticated host={host} agents={agents} flashText={flashText} onSwapEngine={handleSwapEngine} />

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="hidden shrink-0 sm:block">
              <LanguageSwitcher iconOnly />
            </div>
            <Link
              to="/app"
              className="inline-flex h-8 shrink-0 items-center rounded-full bg-[var(--accent)] px-3 text-xs font-semibold whitespace-nowrap text-white shadow-sm"
            >
              {t('nav.openApp')}
            </Link>
            <button
              type="button"
              onClick={() => setDiffOpen(true)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--fill)] px-2 text-xs font-semibold whitespace-nowrap xl:px-2.5"
            >
              <FileDiff size={14} className="shrink-0 text-[#34c759]" />
              <span className="hidden xl:inline">{pick('产出文件', 'Files')}</span>
              <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10.5px] font-semibold text-white">
                {activeThread.changes}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] whitespace-nowrap"
              aria-label={pick('详情', 'Details')}
            >
              <MoreHorizontal size={16} />
            </button>
          </div>
        </header>

        {/* Compact Mobile Scenario Switcher */}
        <div className="flex items-center justify-center gap-1.5 border-b border-[var(--sep)] bg-[var(--surface)] px-3 py-2 lg:hidden">
          <button
            type="button"
            onClick={() => setScenario('business')}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              scenario === 'business' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
            }`}
          >
            {pick('商业决策与内容组', 'Business & Content')}
          </button>
          <button
            type="button"
            onClick={() => setScenario('engineering')}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              scenario === 'engineering' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
            }`}
          >
            {pick('研发交付示例', 'Engineering Example')}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 pt-6 pb-36 sm:px-6">
          <div className="mx-auto flex max-w-[780px] flex-col gap-3.5">
            {activeThread.messages.map((m, i) => {
              if (m.from === 'system') {
                return (
                  <div key={m.id} className="self-center rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs text-[var(--ink-2)]">
                    {m.text}
                  </div>
                );
              }
              if (m.from === 'user') {
                return (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[min(560px,82%)] rounded-[20px] rounded-br-md bg-[var(--accent)] px-3.5 py-2.5 text-[15px] text-white">
                      {m.text}
                    </div>
                  </div>
                );
              }
              const sender = agentById(m.from);
              const isDeliverable = m.text.startsWith('【定稿');
              return (
                <div key={m.id} className="flex items-start gap-2.5">
                  <div className="w-7.5 shrink-0 pt-5">
                    <AgentAvatar name={sender?.name || 'A'} grad={sender?.grad || 0} size={30} />
                  </div>
                  <div className="flex min-w-0 max-w-[min(620px,85%)] flex-col items-start gap-1.5">
                    <div className="flex items-center gap-1.5 pl-1 text-xs text-[var(--ink-2)]">
                      <span>{sender?.name}</span>
                      {sender && <EnginePill engine={sender.engine} />}
                    </div>
                    {m.steps && (
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-2.5 py-1 text-xs text-[var(--ink-2)]">
                        <Check size={12} className="text-[#34c759]" /> {m.steps}
                      </div>
                    )}
                    <div className="rounded-[20px] rounded-bl-md bg-[var(--bubble-in)] px-3.5 py-2.5 text-[15px] leading-relaxed shadow-xs ring-1 ring-black/5 dark:ring-white/8">
                      {m.text}
                      {isDeliverable && (
                        <div className="mt-2.5 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(m.id, m.text)}
                            className="inline-flex items-center gap-1 rounded-full bg-[var(--fill-2)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]"
                          >
                            {copiedMsgId === m.id ? <Check size={12} /> : <Copy size={12} />}
                            <span>{copiedMsgId === m.id ? pick('已复制', 'Copied') : pick('复制定稿', 'Copy')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                    {m.approval && !m.approval.done && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3 shadow-md">
                        <div>
                          <div className="text-xs font-semibold text-amber-500">{seed.approvalMeta.title}</div>
                          <div className="mt-0.5 text-xs text-[var(--ink-2)]">{m.approval.cmd}</div>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleApprove(i, false)}
                            className="h-8 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold"
                          >
                            {seed.approvalMeta.rejectLabel}
                          </button>
                          <button
                            type="button"
                            data-track="cta_showcase_approve"
                            onClick={() => handleApprove(i, true)}
                            className="h-8 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white"
                          >
                            {seed.approvalMeta.approveLabel}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="absolute bottom-4 left-1/2 z-20 w-[min(780px,calc(100%-32px))] -translate-x-1/2">
          <div className="flex items-end gap-2 rounded-[26px] border border-[var(--sep)] bg-[var(--elevated)] p-2 shadow-xl backdrop-blur-2xl">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={pick('发一条派活消息试试效果…', 'Send a demo task to try it out…')}
              className="max-h-36 min-w-0 flex-1 resize-none bg-transparent px-3 py-1.5 text-[15px] outline-none"
            />
            <button
              type="button"
              onClick={handleSend}
              className={`inline-flex h-8.5 w-8.5 items-center justify-center rounded-full ${
                input.trim() ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-3)]'
              }`}
              aria-label={pick('发送', 'Send')}
            >
              <ArrowUp size={17} />
            </button>
          </div>
        </div>
      </main>

      <CreateAgentModal
        open={agentModal}
        onClose={() => setAgentModal(false)}
        host={host}
        existingCount={agents.length}
        onCreate={(name, role, engine) => {
          const id = `a_${Date.now()}`;
          setAgents((prev) => [
            ...prev,
            { id, rawId: id, hostId: host.id, name, role, engine, grad: prev.length, workspace: '~/workspaces/growth-content', status: 'idle' },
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
              workspace: '~/workspaces/growth-content',
              changes: 0,
              writer: null,
              typing: [],
              messages: [{ id: `w_${Date.now()}`, from: id, text: `你好，我是${name}（${role} · ${engine}）。` }],
            },
          ]);
          setActiveId(`dm-${id}`);
          flash(`${name} 已加入演示团队`);
        }}
      />

      <CreateGroupModal open={groupModal} onClose={() => setGroupModal(false)} agents={agents} onCreate={() => {}} />

      <SkillsModal
        open={skillsModal}
        onClose={() => setSkillsModal(false)}
        skills={skills}
        onInstall={async (src) => {
          const name = src.split('/').pop() || 'custom-skill';
          setSkills((prev) => [{ name, description: `来自 ${src}（体验模式）`, enabled: true }, ...prev]);
          flash(`已为体验团队启用 ${name}`);
          return true;
        }}
        onToggle={async (name, enabled) => {
          setSkills((prev) => prev.map((s) => (s.name === name ? { ...s, enabled } : s)));
        }}
      />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        host={host}
        thread={activeThread}
        agents={agents}
        threads={threads}
        onSwitchEngine={(_tid, aid, engine) => {
          setAgents((prev) => prev.map((a) => (a.id === aid ? { ...a, engine } : a)));
          flash(`已切换为 ${engine}`);
        }}
        onGotoThread={(tid) => setActiveId(tid)}
        onUpdateGroup={() => flash('体验模式下暂不修改群成员')}
      />

      <DiffDrawer
        open={diffOpen}
        onClose={() => setDiffOpen(false)}
        diff={{
          loading: false,
          branch: seed.diff.branch,
          changedFiles: seed.diff.changedFiles,
          diffText: seed.diff.diffText,
        }}
        onCommit={() => {
          setThreads((prev) => prev.map((item) => (item.id === activeThread.id ? { ...item, changes: 0 } : item)));
          flash(pick('已归档本次产出文件', 'Archived deliverables'));
        }}
      />
    </div>
  );
}
