import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUp, FileDiff, MoreHorizontal } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import { useImeGuard } from '@/lib/imeGuard';
import { useMobileViewport } from '@/lib/useMobileViewport';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import { DynamicIsland } from '@/components/DynamicIsland';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { DemoMessageList } from './DemoMessageList';
import { DemoOverlays } from './DemoOverlays';
import { DemoSidebar } from './DemoSidebar';
import { getDemoScenarioSeed } from './demoScenarioData';
import type { ShowcaseTabId } from '@/components/landing/showcaseData';
import { useT } from '@/lib/i18n';
import type { Agent, EngineKey, Host, Skill, Thread } from '@/types/musedesk';

export function DemoPage() {
  const { t, pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const ime = useImeGuard();
  const { keyboardOpen } = useMobileViewport();
  const userPickedScenarioRef = useRef(false);
  const [scenario, setScenario] = useState<ShowcaseTabId>(() => (isZh ? 'business' : 'engineering'));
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
    if (!userPickedScenarioRef.current) {
      setScenario(isZh ? 'business' : 'engineering');
    }
  }, [isZh]);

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

  const selectScenario = (next: ShowcaseTabId) => {
    userPickedScenarioRef.current = true;
    setScenario(next);
  };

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
    <div
      data-testid="demo-page"
      data-scenario={scenario}
      className="relative grid h-[var(--app-vh,100dvh)] grid-cols-1 overflow-hidden bg-[var(--bg)] text-[var(--ink)] md:grid-cols-[300px_minmax(0,1fr)]"
    >
      <DemoSidebar
        isZh={isZh}
        host={host}
        agents={agents}
        threads={threads}
        skills={skills}
        activeId={activeId}
        agentById={agentById}
        onSelectThread={setActiveId}
        onOpenAgentModal={() => setAgentModal(true)}
        onOpenSkillsModal={() => setSkillsModal(true)}
        t={t}
        pick={pick}
      />

      <main className="relative flex min-h-0 min-w-0 flex-col">
        <header className="relative z-30 flex h-16 shrink-0 items-center gap-2 border-b border-[var(--sep)] bg-[var(--surface)] px-3 backdrop-blur-2xl sm:gap-3 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="shrink-0">
              {activeThread.type === 'group' ? (
                <GroupAvatar threadId={activeThread.id} members={activeThread.members.map((id) => agentById(id)).filter(Boolean) as Agent[]} fallbackName={activeThread.name} size={34} />
              ) : (
                <AgentAvatar name={agentById(activeThread.agentId)?.name || 'A'} grad={agentById(activeThread.agentId)?.grad || 0} size={34} />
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

          <div role="tablist" aria-label={pick('切换体验场景', 'Switch demo scenario')} className="hidden items-center gap-1 rounded-full bg-[var(--fill-2)] p-0.5 lg:inline-flex">
            <button
              type="button"
              role="tab"
              aria-selected={scenario === 'business'}
              data-track="cta_showcase_tab_a"
              onClick={() => selectScenario('business')}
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
              onClick={() => selectScenario('engineering')}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                scenario === 'engineering' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {pick('研发交付示例', 'Engineering Example')}
            </button>
          </div>

          <div className="hidden shrink-0 md:block">
            <DynamicIsland authenticated host={host} agents={agents} flashText={flashText} onSwapEngine={handleSwapEngine} />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="hidden shrink-0 sm:block">
              <LanguageSwitcher iconOnly />
            </div>
            <Link to="/app" className="inline-flex h-11 shrink-0 items-center rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold whitespace-nowrap text-white shadow-sm sm:h-8 sm:px-3">
              {t('nav.openApp')}
            </Link>
            <button
              type="button"
              onClick={() => setDiffOpen(true)}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold whitespace-nowrap sm:h-8 sm:px-2 xl:px-2.5"
              aria-label={pick('产出文件', 'Files')}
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
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] whitespace-nowrap sm:h-8 sm:w-8"
              aria-label={pick('详情', 'Details')}
            >
              <MoreHorizontal size={16} />
            </button>
          </div>
        </header>

        <div className="flex items-center justify-center gap-1.5 border-b border-[var(--sep)] bg-[var(--surface)] px-3 py-2 lg:hidden">
          <button
            type="button"
            onClick={() => selectScenario('business')}
            className={`min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-semibold sm:min-h-0 sm:py-1 ${
              scenario === 'business' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
            }`}
          >
            {pick('商业决策与内容组', 'Business & Content')}
          </button>
          <button
            type="button"
            onClick={() => selectScenario('engineering')}
            className={`min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-semibold sm:min-h-0 sm:py-1 ${
              scenario === 'engineering' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
            }`}
          >
            {pick('研发交付示例', 'Engineering Example')}
          </button>
        </div>

        <DemoMessageList
          messages={activeThread.messages}
          approvalMeta={seed.approvalMeta}
          copiedMsgId={copiedMsgId}
          agentById={agentById}
          onCopyMessage={handleCopyMessage}
          onApprove={handleApprove}
          pick={pick}
        />

        <div
          className={`shrink-0 border-t border-[var(--sep)] bg-[var(--bg)]/95 px-3 pt-2 pb-3 backdrop-blur-xl sm:px-4 ${keyboardOpen ? '' : 'safe-pb'}`}
        >
          <div className="mx-auto flex w-full max-w-[780px] items-end gap-2 rounded-[26px] border border-[var(--sep)] bg-[var(--elevated)] p-2 shadow-xl backdrop-blur-2xl">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={ime.onCompositionEnd}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  if (ime.shouldSuppressConfirmKey(e)) return;
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={pick('发一条派活消息试试效果…', 'Send a demo task to try it out…')}
              className="max-h-36 min-w-0 flex-1 resize-none bg-transparent px-3 py-2 text-[16px] outline-none sm:py-1.5 sm:text-[15px]"
            />
            <button
              type="button"
              onClick={handleSend}
              className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full sm:h-8.5 sm:w-8.5 ${
                input.trim() ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-3)]'
              }`}
              aria-label={pick('发送', 'Send')}
            >
              <ArrowUp size={17} />
            </button>
          </div>
        </div>
      </main>

      <DemoOverlays
        host={host}
        agents={agents}
        threads={threads}
        activeThread={activeThread}
        skills={skills}
        diff={seed.diff}
        agentModal={agentModal}
        groupModal={groupModal}
        skillsModal={skillsModal}
        settingsOpen={settingsOpen}
        diffOpen={diffOpen}
        onCloseAgentModal={() => setAgentModal(false)}
        onCloseGroupModal={() => setGroupModal(false)}
        onCloseSkillsModal={() => setSkillsModal(false)}
        onCloseSettings={() => setSettingsOpen(false)}
        onCloseDiff={() => setDiffOpen(false)}
        setAgents={setAgents}
        setThreads={setThreads}
        setSkills={setSkills}
        setActiveId={setActiveId}
        flash={flash}
        pick={pick}
      />
    </div>
  );
}
