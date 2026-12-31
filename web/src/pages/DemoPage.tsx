import { useEffect, useMemo, useRef, useState } from 'react';
import type { ShowcaseTabId } from '@/components/landing/showcaseData';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';
import { useMobileViewport } from '@/lib/useMobileViewport';
import type { Agent, EngineKey, Host, Skill, Thread } from '@/types/musedesk';
import { DemoComposerBar, DemoHeaderBar } from './DemoChromeParts';
import { DemoMessageList } from './DemoMessageList';
import { DemoOverlays } from './DemoOverlays';
import { DemoSidebar } from './DemoSidebar';
import { getDemoScenarioSeed } from './demoScenarioData';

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
    if (!userPickedScenarioRef.current) setScenario(isZh ? 'business' : 'engineering');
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
                ...item.messages.map((m, i) => (i === idx && m.approval ? { ...m, approval: { ...m.approval, done: true } } : m)),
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
    if (!(await copyTextWithFallback(text))) return;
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
        isZh={isZh} host={host} agents={agents} threads={threads} skills={skills} activeId={activeId}
        agentById={agentById} onSelectThread={setActiveId} onOpenAgentModal={() => setAgentModal(true)}
        onOpenSkillsModal={() => setSkillsModal(true)} t={t} pick={pick}
      />

      <main className="relative flex min-h-0 min-w-0 flex-col">
        <DemoHeaderBar
          host={host} agents={agents} activeThread={activeThread} scenario={scenario} flashText={flashText}
          agentById={agentById} onSelectScenario={selectScenario} onSwapEngine={handleSwapEngine}
          onOpenDiff={() => setDiffOpen(true)} onOpenSettings={() => setSettingsOpen(true)} t={t} pick={pick}
        />

        <DemoMessageList
          messages={activeThread.messages} approvalMeta={seed.approvalMeta} copiedMsgId={copiedMsgId}
          agentById={agentById} onCopyMessage={handleCopyMessage} onApprove={handleApprove} pick={pick}
        />

        <DemoComposerBar
          input={input} onChangeInput={setInput} onSend={handleSend} keyboardOpen={keyboardOpen} ime={ime} pick={pick}
        />
      </main>

      <DemoOverlays
        host={host} agents={agents} threads={threads} activeThread={activeThread} skills={skills} diff={seed.diff}
        agentModal={agentModal} groupModal={groupModal} skillsModal={skillsModal} settingsOpen={settingsOpen}
        diffOpen={diffOpen} onCloseAgentModal={() => setAgentModal(false)} onCloseGroupModal={() => setGroupModal(false)}
        onCloseSkillsModal={() => setSkillsModal(false)} onCloseSettings={() => setSettingsOpen(false)}
        onCloseDiff={() => setDiffOpen(false)} setAgents={setAgents} setThreads={setThreads} setSkills={setSkills}
        setActiveId={setActiveId} flash={flash} pick={pick}
      />
    </div>
  );
}
