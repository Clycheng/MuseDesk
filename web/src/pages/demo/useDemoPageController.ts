import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { copyTextWithFallback } from '@/lib/contact';
import type { Agent, EngineKey, Host, Skill, Thread } from '@/types/musedesk';
import type { DemoDiffData } from '../demoScenarioData';
import {
  applyQuickBranchEffect,
  buildPlaybackVisibleMessages,
  buildScenarioFreeReplies,
  DEFAULT_DEMO_SCENARIO,
  getDemoScenarioConfig,
  listDemoScenarios,
} from './demoPlaybackLogic';
import type { DemoPrototypeVariant, DemoQuickBranch, DemoScenarioId } from './demoTypes';

const REPLAY_STEP_MS = 900;

export function useDemoPageController(isZh: boolean, pick: (zh: string, en: string) => string) {
  const [scenario, setScenario] = useState<DemoScenarioId>(DEFAULT_DEMO_SCENARIO);
  const scenarios = useMemo(() => listDemoScenarios(isZh), [isZh]);
  const config = useMemo(() => getDemoScenarioConfig(scenario, isZh), [scenario, isZh]);

  const [host, setHost] = useState<Host>(config.host);
  const [agents, setAgents] = useState<Agent[]>(config.agents);
  const [threads, setThreads] = useState<Thread[]>(config.threads);
  const [skills, setSkills] = useState<Skill[]>(config.skills);
  const [diff, setDiff] = useState<DemoDiffData>(config.diff);
  const [prototypeVariant, setPrototypeVariant] = useState<DemoPrototypeVariant>(config.prototypeSpec?.variant ?? 'clean');
  const [activeSpaceId, setActiveSpaceId] = useState<'company' | 'personal'>('company');
  const [activeId, setActiveId] = useState('g1');
  const [input, setInput] = useState('');
  const [flashText, setFlashText] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [revealedCount, setRevealedCount] = useState<number | null>(null);
  const [prototypeOpen, setPrototypeOpen] = useState(false);

  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearScheduledTimers = useCallback(() => {
    for (const id of timersRef.current) clearTimeout(id);
    timersRef.current = [];
  }, []);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current = timersRef.current.filter((tId) => tId !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  useEffect(() => {
    clearScheduledTimers();
    setPlaying(false); setRevealedCount(null); setHost(config.host); setAgents(config.agents);
    setThreads(config.threads); setSkills(config.skills); setDiff(config.diff);
    setPrototypeVariant(config.prototypeSpec?.variant ?? 'clean');
    setActiveSpaceId('company'); setActiveId('g1'); setCopiedMsgId(null); setPrototypeOpen(false);
  }, [config, clearScheduledTimers]);

  useEffect(() => {
    document.title = pick('MuseDesk 6 大真实剧本交互体验', 'MuseDesk Interactive Demo');
    return () => {
      clearScheduledTimers();
      if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
    };
  }, [pick, clearScheduledTimers]);

  const flash = useCallback((msg: string) => {
    if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
    setFlashText(msg);
    flashTimerRef.current = setTimeout(() => { setFlashText(null); flashTimerRef.current = null; }, 2400);
  }, []);

  const activeThread = threads.find((item) => item.id === activeId) ?? threads[0];
  const agentById = (id: string) => agents.find((a) => a.id === id);
  const visibleMessages = buildPlaybackVisibleMessages(activeThread.messages, activeThread.id === 'g1' ? revealedCount : null);
  const isPartialReplay = activeThread.id === 'g1' && revealedCount !== null && revealedCount < activeThread.messages.length;
  const activeSpace = config.spaces?.find((s) => s.id === activeSpaceId);

  useEffect(() => {
    if (!playing || activeThread.id !== 'g1') return;
    const total = activeThread.messages.length;
    if ((revealedCount ?? total) >= total) { setPlaying(false); setRevealedCount(null); return; }
    const id = setTimeout(() => setRevealedCount((c) => (c === null ? total : Math.min(total, c + 1))), REPLAY_STEP_MS);
    return () => clearTimeout(id);
  }, [playing, revealedCount, activeThread.id, activeThread.messages.length]);

  const startReplay = () => { clearScheduledTimers(); setActiveId('g1'); setRevealedCount(1); setPlaying(true); };

  const handleRunBranch = (branch: DemoQuickBranch) => {
    clearScheduledTimers(); setPlaying(false); setRevealedCount(null);
    const tid = activeThread.id, now = Date.now();
    setThreads((prev) => prev.map((it) => (it.id === tid ? { ...it, messages: [...it.messages, { id: `ub_${now}`, from: 'user', text: branch.userPrompt }] } : it)));
    const nextEff = applyQuickBranchEffect({ agents, diff, prototypeVariant, activeSpaceId }, branch);
    if (branch.effect) { setAgents(nextEff.agents); setDiff(nextEff.diff); setPrototypeVariant(nextEff.prototypeVariant); setActiveSpaceId(nextEff.activeSpaceId); }
    branch.replies.forEach((rep, idx) => {
      scheduleTimer(() => {
        setThreads((prev) => prev.map((it) => (it.id === tid ? { ...it, changes: it.changes + (idx === 0 ? 1 : 0), messages: [...it.messages, { id: `br_${now}_${idx}`, from: rep.from, steps: rep.steps, text: rep.text }] } : it)));
      }, 450 * (idx + 1));
    });
    if (branch.effect?.prototypeVariant) flash(pick('已更新交互原型变体，可点上方预览', 'Updated prototype variant'));
    else if (branch.effect?.swapEngineTo) flash(pick(`已热切模型至 ${branch.effect.swapEngineTo}`, `Swapped engine to ${branch.effect.swapEngineTo}`));
    else if (branch.effect?.spaceId) flash(pick('已切换独立物理空间，记忆与 Git 身份完全隔离', 'Switched isolated workspace'));
  };

  const handleSend = () => {
    const text = input.trim();
    if (!text) return;
    setInput(''); setPlaying(false); setRevealedCount(null);
    const tid = activeThread.id, now = Date.now();
    const leadId = activeThread.type === 'dm' ? activeThread.agentId : activeThread.lead;
    setThreads((prev) => prev.map((it) => (it.id === tid ? { ...it, messages: [...it.messages, { id: `u_${now}`, from: 'user', text }] } : it)));
    buildScenarioFreeReplies(config, text, leadId, now).forEach((msg, idx) => {
      scheduleTimer(() => {
        setThreads((prev) => prev.map((it) => (it.id === tid ? { ...it, changes: it.changes + (idx === 0 ? 1 : 0), messages: [...it.messages, msg] } : it)));
      }, 500 * (idx + 1));
    });
  };

  const handleApprove = (idx: number, allow: boolean) => {
    setAgents((prev) => prev.map((a) => (a.id === 'a2' ? { ...a, status: 'idle' } : a)));
    setThreads((prev) => prev.map((it) => (it.id === activeThread.id ? { ...it, messages: [...it.messages.map((m, i) => (i === idx && m.approval ? { ...m, approval: { ...m.approval, done: true } } : m)), { id: `ap_${Date.now()}`, from: 'a2', steps: allow ? config.approvalMeta.approvedSteps : undefined, text: allow ? config.approvalMeta.approvedText : config.approvalMeta.rejectedText }] } : it)));
    flash(allow ? pick('已拍板定稿并输出成品', 'Approved and finalized') : pick('已退回修改', 'Returned for revision'));
  };

  const handleSwapEngine = (from: EngineKey, to: EngineKey) => {
    setAgents((prev) => prev.map((a) => (a.engine === from ? { ...a, engine: to } : a)));
    setHost((h) => ({ ...h }));
    flash(pick(`已将使用 ${from} 的成员切换为 ${to}`, `Switched ${from} members to ${to}`));
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    if (!(await copyTextWithFallback(text))) return;
    setCopiedMsgId(msgId); flash(pick('已复制定稿内容', 'Copied final deliverable'));
    scheduleTimer(() => setCopiedMsgId(null), 1800);
  };

  return {
    scenario, setScenario, scenarios, config, host, agents, setAgents, threads, setThreads, skills, setSkills, diff,
    prototypeVariant, setPrototypeVariant, activeSpaceId, setActiveSpaceId, activeSpace, activeId, setActiveId,
    activeThread, agentById, input, setInput, flashText, flash, copiedMsgId, playing, setPlaying, setRevealedCount,
    visibleMessages, isPartialReplay, prototypeOpen, setPrototypeOpen, startReplay, handleRunBranch, handleSend,
    handleApprove, handleSwapEngine, handleCopyMessage,
  };
}
