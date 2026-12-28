import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowUp, Check, FileDiff, Layers, MoreHorizontal, Plus } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { AgentAvatar, EnginePill, GroupAvatar } from '@/components/Avatar';
import { DynamicIsland } from '@/components/DynamicIsland';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { CreateAgentModal, CreateGroupModal, SkillsModal } from '@/components/Modals';
import { DiffDrawer, SettingsDrawer } from '@/components/Drawers';
import { useT } from '@/lib/i18n';
import type { Agent, EngineKey, Host, Skill, Thread } from '@/types/musedesk';

function getDemoSeed(isZh: boolean): { host: Host; agents: Agent[]; threads: Thread[] } {
  const host: Host = {
    id: 'demo-h1',
    name: isZh ? 'Mac mini（演示主机）' : 'Mac mini (Demo Host)',
    kind: 'mac',
    os: 'macOS 15',
    arch: 'arm64',
    status: 'online',
    engines: {
      Claude: { logged: true, account: 'demo@musedesk.cc' },
      Codex: { logged: true, account: 'demo@musedesk.cc' },
      Antigravity: { logged: true, account: 'demo@gmail.com' },
    },
    usage: {
      Claude: { plan: isZh ? 'Max 套餐' : 'Max Plan', used: 62, reset: isZh ? '2 小时 14 分后重置' : 'Resets in 2h 14m', today: 128 },
      Codex: { plan: isZh ? 'Plus 套餐' : 'Plus Plan', used: 81, reset: isZh ? '47 分钟后重置' : 'Resets in 47m', today: 236 },
      Antigravity: { plan: 'AI Pro', used: 24, reset: isZh ? '明天 08:00 重置' : 'Resets tomorrow 08:00', today: 41 },
    },
  };
  const agents: Agent[] = isZh
    ? [
        { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: '前端小助手', role: '前端工程师', engine: 'Claude', grad: 0, workspace: '~/projects/musedesk', status: 'idle' },
        { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '后端老张', role: '后端工程师', engine: 'Codex', grad: 1, workspace: '~/projects/musedesk', status: 'waiting' },
        { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: '测试小王', role: '测试验收', engine: 'Antigravity', grad: 2, workspace: '~/projects/musedesk', status: 'idle' },
      ]
    : [
        { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Frontend AI', role: 'Frontend Engineer', engine: 'Claude', grad: 0, workspace: '~/projects/musedesk', status: 'idle' },
        { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Backend AI', role: 'Backend Engineer', engine: 'Codex', grad: 1, workspace: '~/projects/musedesk', status: 'waiting' },
        { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'QA Reviewer', role: 'QA & E2E', engine: 'Antigravity', grad: 2, workspace: '~/projects/musedesk', status: 'idle' },
      ];
  const threads: Thread[] = isZh
    ? [
        {
          id: 'g1',
          rawId: 'g1',
          hostId: 'demo-h1',
          type: 'group',
          name: '登录改造小组',
          agentId: '',
          members: ['a1', 'a2', 'a3'],
          lead: 'a1',
          workspace: '~/projects/musedesk',
          changes: 3,
          writer: 'a2',
          typing: [],
          messages: [
            { id: 'm1', from: 'user', text: '登录页要加 6 位动态验证码，前后端一起弄一下。' },
            {
              id: 'm2',
              from: 'a1',
              steps: '读完了登录页和认证模块',
              text: '收到，我来拆一下：我改登录页的输入框和报错提示；@后端老张 负责验证码校验接口；都改完后 @测试小王 跑一遍回归。',
            },
            { id: 'm3', from: 'a1', steps: '修改了 src/pages/Login.tsx', text: '登录页改好了，输入时会自动去掉空格，错误提示也加上了。' },
            { id: 'm4', from: 'system', text: '后端老张 开始改代码，其他成员暂时只看不改' },
            {
              id: 'm5',
              from: 'a2',
              steps: '修改了 src/auth/totp.ts',
              text: '校验接口写好了。需要跑一次测试库迁移，确认没问题，可以吗？',
              approval: { cmd: 'pnpm db:migrate:test', done: false },
            },
          ],
        },
        {
          id: 'dm-a1', rawId: 'dm-a1', hostId: 'demo-h1', type: 'dm', name: '', agentId: 'a1', members: [], lead: '', workspace: '~/projects/musedesk', changes: 0, writer: null, typing: [],
          messages: [
            { id: 'd1', from: 'user', text: '首页在手机上按钮挤在一起了，看下。' },
            { id: 'd2', from: 'a1', steps: '用了技能 ui-ux-pro-max', text: '已调整：375px 宽度下操作栏会自动换行，点击区域不小于 44px。' },
          ],
        },
        {
          id: 'dm-a2', rawId: 'dm-a2', hostId: 'demo-h1', type: 'dm', name: '', agentId: 'a2', members: [], lead: '', workspace: '~/projects/musedesk', changes: 0, writer: null, typing: [],
          messages: [
            { id: 'd3', from: 'user', text: '订单列表接口有点慢，查一下。' },
            { id: 'd4', from: 'a2', text: '慢在 created_at 没有索引，加上之后从 1.8 秒降到 120 毫秒。要我提交吗？' },
          ],
        },
        {
          id: 'dm-a3', rawId: 'dm-a3', hostId: 'demo-h1', type: 'dm', name: '', agentId: 'a3', members: [], lead: '', workspace: '~/projects/musedesk', changes: 0, writer: null, typing: [],
          messages: [{ id: 'd5', from: 'a3', text: '你好，我是测试小王，负责跑测试和在浏览器里验收页面。' }],
        },
      ]
    : [
        {
          id: 'g1',
          rawId: 'g1',
          hostId: 'demo-h1',
          type: 'group',
          name: 'Auth Sprint Squad',
          agentId: '',
          members: ['a1', 'a2', 'a3'],
          lead: 'a1',
          workspace: '~/projects/musedesk',
          changes: 3,
          writer: 'a2',
          typing: [],
          messages: [
            { id: 'm1', from: 'user', text: 'Add 6-digit OTP verification to the login flow — frontend, backend, and tests.' },
            {
              id: 'm2',
              from: 'a1',
              steps: 'Read LoginPage & auth module',
              text: 'Got it — I’ll update the OTP input & error states; @Backend AI please implement the verification API; once done @QA Reviewer will run E2E.',
            },
            { id: 'm3', from: 'a1', steps: 'Edited src/pages/Login.tsx', text: 'Login form updated with auto-trimming 6-digit OTP input and crisp validation feedback.' },
            { id: 'm4', from: 'system', text: 'Backend AI acquired WriteLease on ~/projects/musedesk' },
            {
              id: 'm5',
              from: 'a2',
              steps: 'Edited src/auth/totp.ts',
              text: 'Verification API is ready. May I run the test DB migration to verify?',
              approval: { cmd: 'pnpm db:migrate:test', done: false },
            },
          ],
        },
        {
          id: 'dm-a1', rawId: 'dm-a1', hostId: 'demo-h1', type: 'dm', name: '', agentId: 'a1', members: [], lead: '', workspace: '~/projects/musedesk', changes: 0, writer: null, typing: [],
          messages: [
            { id: 'd1', from: 'user', text: 'Buttons on mobile hero feel cramped — please check.' },
            { id: 'd2', from: 'a1', steps: 'Loaded skill ui-ux-pro-max', text: 'Fixed: toolbar wraps cleanly below 375px with ≥44px touch targets.' },
          ],
        },
        {
          id: 'dm-a2', rawId: 'dm-a2', hostId: 'demo-h1', type: 'dm', name: '', agentId: 'a2', members: [], lead: '', workspace: '~/projects/musedesk', changes: 0, writer: null, typing: [],
          messages: [
            { id: 'd3', from: 'user', text: 'Orders list API feels slow — can you profile it?' },
            { id: 'd4', from: 'a2', text: 'Missing index on created_at. Adding it dropped p95 latency from 1.8s to 120ms. Ready to commit?' },
          ],
        },
        {
          id: 'dm-a3', rawId: 'dm-a3', hostId: 'demo-h1', type: 'dm', name: '', agentId: 'a3', members: [], lead: '', workspace: '~/projects/musedesk', changes: 0, writer: null, typing: [],
          messages: [{ id: 'd5', from: 'a3', text: 'Hi! I’m QA Reviewer — I run tests and verify UI flows in headless Chrome.' }],
        },
      ];
  return { host, agents, threads };
}

const INITIAL_SKILLS: Skill[] = [
  { name: 'ui-ux-pro-max', description: '界面设计规范与无障碍检查', enabled: true },
  { name: 'frontend-design', description: '高质量前端页面审美与排版', enabled: true },
  { name: 'superpowers', description: '全栈工程研发工作流技能包', enabled: true },
];

export function DemoPage() {
  const { t, pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const initialSeed = getDemoSeed(isZh);
  const [host, setHost] = useState<Host>(initialSeed.host);
  const [agents, setAgents] = useState<Agent[]>(initialSeed.agents);
  const [threads, setThreads] = useState<Thread[]>(initialSeed.threads);

  useEffect(() => {
    const next = getDemoSeed(isZh);
    setHost(next.host);
    setAgents(next.agents);
    setThreads(next.threads);
  }, [isZh]);
  const [activeId, setActiveId] = useState('g1');
  const [skills, setSkills] = useState<Skill[]>(INITIAL_SKILLS);
  const [input, setInput] = useState('');
  const [flashText, setFlashText] = useState<string | null>(null);

  const [agentModal, setAgentModal] = useState(false);
  const [groupModal, setGroupModal] = useState(false);
  const [skillsModal, setSkillsModal] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);

  useEffect(() => {
    document.title = 'MuseDesk 交互演示';
  }, []);

  const flash = (msg: string) => {
    setFlashText(msg);
    window.setTimeout(() => setFlashText(null), 2400);
  };

  const activeThread = threads.find((t) => t.id === activeId) ?? threads[0];
  const agentById = (id: string) => agents.find((a) => a.id === id);

  const handleSend = () => {
    const text = input.trim();
    if (!text) return;
    setInput('');
    setThreads((prev) =>
      prev.map((t) =>
        t.id === activeThread.id ? { ...t, messages: [...t.messages, { id: `u_${Date.now()}`, from: 'user', text }] } : t,
      ),
    );
    const responder = activeThread.type === 'dm' ? activeThread.agentId : activeThread.lead;
    window.setTimeout(() => {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === activeThread.id
            ? {
                ...t,
                changes: t.changes + 1,
                messages: [
                  ...t.messages,
                  {
                    id: `r_${Date.now()}`,
                    from: responder,
                    steps: '已更新演示代码并同步共享上下文',
                    text: `收到！「${text}」已处理完（演示模式模拟回复，进入真实工作台即可连接你的本机 AI）。`,
                  },
                ],
              }
            : t,
        ),
      );
    }, 900);
  };

  const handleApprove = (idx: number, allow: boolean) => {
    setAgents((prev) => prev.map((a) => (a.id === 'a2' ? { ...a, status: 'idle' } : a)));
    setThreads((prev) =>
      prev.map((t) =>
        t.id === activeThread.id
          ? {
              ...t,
              messages: [
                ...t.messages.map((m, i) =>
                  i === idx && m.approval ? { ...m, approval: { ...m.approval, done: true } } : m,
                ),
                {
                  id: `ap_${Date.now()}`,
                  from: 'a2',
                  steps: allow ? '执行了 pnpm db:migrate:test' : undefined,
                  text: allow ? '迁移测试通过！@测试小王 可以开始回归验收了。' : '好的，已取消执行。',
                },
              ],
            }
          : t,
      ),
    );
    flash(allow ? '已允许执行并完成验证' : '已拒绝执行');
  };

  const handleSwapEngine = (from: EngineKey, to: EngineKey) => {
    setAgents((prev) => prev.map((a) => (a.engine === from ? { ...a, engine: to } : a)));
    setHost((h) => ({ ...h }));
    flash(`已将使用 ${from} 的 Agent 切换为 ${to}`);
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
                {isZh ? '演示' : 'Demo'}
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
            aria-label="创建 Agent"
          >
            <Plus size={17} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3">
          <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.groups')}</div>
          {threads
            .filter((t) => t.type === 'group')
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveId(t.id)}
                className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left ${
                  activeId === t.id ? 'text-white' : 'hover:bg-[var(--fill-2)]'
                }`}
              >
                {activeId === t.id && (
                  <motion.span layoutId="demo-hl" transition={APPLE_SPRING} className="absolute inset-0 rounded-2xl bg-[var(--accent)]" />
                )}
                <span className="relative z-10">
                  <GroupAvatar
                    threadId={t.id}
                    members={t.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                    fallbackName={t.name}
                    size={42}
                  />
                </span>
                <span className="relative z-10 min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-semibold">{t.name}</span>
                  <span className={`block truncate text-xs ${activeId === t.id ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>
                    {pick(`${t.members.length} 位成员 · 共用代码`, `${t.members.length} members · shared repo`)}
                  </span>
                </span>
              </button>
            ))}

          <div className="px-3 pt-4 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">Agent</div>
          {agents.map((a) => {
            const dmId = `dm-${a.id}`;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => setActiveId(dmId)}
                className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left ${
                  activeId === dmId ? 'text-white' : 'hover:bg-[var(--fill-2)]'
                }`}
              >
                {activeId === dmId && (
                  <motion.span layoutId="demo-hl" transition={APPLE_SPRING} className="absolute inset-0 rounded-2xl bg-[var(--accent)]" />
                )}
                <span className="relative z-10">
                  <AgentAvatar name={a.name} grad={a.grad} size={42} status={a.status} />
                </span>
                <span className="relative z-10 min-w-0 flex-1">
                  <span className="flex justify-between text-[14.5px] font-semibold">
                    <span className="truncate">{a.name}</span>
                    <span className={`text-xs ${activeId === dmId ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>{a.engine}</span>
                  </span>
                  <span className={`block truncate text-xs ${activeId === dmId ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>
                    {a.status === 'waiting' ? pick('等你确认', 'Needs approval') : a.role}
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
                  ? pick(`${activeThread.members.length} 位成员 · 共用工作目录`, `${activeThread.members.length} members · shared workspace`)
                  : `${agentById(activeThread.agentId)?.role} · ${agentById(activeThread.agentId)?.engine}`}
              </div>
            </div>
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
              <span className="hidden xl:inline">{t('wb.changes')}</span>
              <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10.5px] font-semibold text-white">
                {activeThread.changes}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] whitespace-nowrap"
              aria-label="详情"
            >
              <MoreHorizontal size={16} />
            </button>
          </div>
        </header>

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
                    <div className="rounded-[20px] rounded-bl-md bg-[var(--bubble-in)] px-3.5 py-2.5 text-[15px] shadow-xs ring-1 ring-black/5 dark:ring-white/8">
                      {m.text}
                    </div>
                    {m.approval && !m.approval.done && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3 shadow-md">
                        <div>
                          <div className="text-xs font-semibold text-amber-500">{pick('需要你确认', 'Approval required')}</div>
                          <code className="font-mono text-xs">{m.approval.cmd}</code>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleApprove(i, false)}
                            className="h-8 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold"
                          >
                            {pick('拒绝', 'Reject')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApprove(i, true)}
                            className="h-8 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white"
                          >
                            {pick('允许', 'Approve')}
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
              placeholder={pick('发一条演示消息试试效果…', 'Send a demo message to try it out…')}
              className="max-h-36 min-w-0 flex-1 resize-none bg-transparent px-3 py-1.5 text-[15px] outline-none"
            />
            <button
              type="button"
              onClick={handleSend}
              className={`inline-flex h-8.5 w-8.5 items-center justify-center rounded-full ${
                input.trim() ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-3)]'
              }`}
              aria-label="发送"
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
          setAgents((prev) => [...prev, { id, rawId: id, hostId: host.id, name, role, engine, grad: prev.length, workspace: '~/projects/musedesk', status: 'idle' }]);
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
              workspace: '~/projects/musedesk',
              changes: 0,
              writer: null,
              typing: [],
              messages: [{ id: `w_${Date.now()}`, from: id, text: `你好，我是${name}（${role} · ${engine}）。` }],
            },
          ]);
          setActiveId(`dm-${id}`);
          flash(`${name} 已加入演示工作台`);
        }}
      />

      <CreateGroupModal open={groupModal} onClose={() => setGroupModal(false)} agents={agents} onCreate={() => {}} />

      <SkillsModal
        open={skillsModal}
        onClose={() => setSkillsModal(false)}
        skills={skills}
        onInstall={async (src) => {
          const name = src.split('/').pop() || 'custom-skill';
          setSkills((prev) => [{ name, description: `来自 ${src}（演示模式）`, enabled: true }, ...prev]);
          flash(`已为演示工作台安装 ${name}`);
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
        onUpdateGroup={() => flash('演示模式下暂不修改群成员')}
      />

      <DiffDrawer
        open={diffOpen}
        onClose={() => setDiffOpen(false)}
        diff={{
          loading: false,
          branch: 'main',
          changedFiles: ['src/auth/totp.ts', 'src/pages/Login.tsx', 'tests/auth.test.ts'],
          diffText:
            '@@ src/auth/totp.ts\n export function verifyTotp(secret: string, token: string) {\n+  const clean = token.replace(/\\s+/g, "");\n+  if (!/^\\d{6}$/.test(clean)) return false;\n+  return authenticator.check(clean, secret);\n }',
        }}
        onCommit={() => {
          setThreads((prev) => prev.map((t) => (t.id === activeThread.id ? { ...t, changes: 0 } : t)));
          flash('演示代码已提交');
        }}
      />
    </div>
  );
}
