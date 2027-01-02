import { useState } from 'react';
import { AlertCircle, Loader2, Rocket, Sparkles, Users } from 'lucide-react';
import {
  buildFirstSquadGroupPayload,
  FIRST_SQUAD_STARTER_PROMPTS,
} from '@/features/chat/onboardingActivationHelpers';
import { getEngineDisplayName, getFirstReadyEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import { generateClientMsgId } from '@musedesk/core';
import type { GroupWorkflowCreateInput, Host, WorkflowAutoHirePreset, WorkspaceInfo, WsEnvelope } from '@/types/musedesk';

export interface FirstSquadAhaCardProps {
  activeHost: Host;
  activeWorkspace: WorkspaceInfo | null;
  creatingGroup: boolean;
  createGroupError: string | null;
  onCreateGroup: (
    name: string,
    memberRawIds: string[],
    leadRawId: string,
    workspacePath?: string,
    workflow?: GroupWorkflowCreateInput,
    autoHirePresets?: WorkflowAutoHirePreset[],
  ) => boolean;
  onClearCreateGroupError?: () => void;
  onSwitchToStarterWizard: () => void;
  onSkipToManual: () => void;
}

function scheduleAutoSendOnGroupCreated(promptText: string) {
  if (typeof window === 'undefined' || !promptText.trim()) return;
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    window.removeEventListener('musedesk:ws-envelope', onEnv);
    clearTimeout(timer);
  };
  const onEnv = (evt: Event) => {
    const env = (evt as CustomEvent<WsEnvelope>).detail;
    if (!env?.type) return;
    if (env.type === 'group.create.failed') return cleanup();
    if (env.type !== 'group.created') return;
    const b = (env.body || {}) as Record<string, unknown>;
    const rawTid = b.thread && typeof b.thread === 'object'
      ? String((b.thread as Record<string, unknown>).id || env.threadId || '')
      : String(env.threadId || '');
    cleanup();
    if (rawTid) {
      window.setTimeout(() => {
        hostWS.send('thread.send', rawTid, '', {
          threadId: rawTid,
          text: promptText.trim(),
          clientMsgId: generateClientMsgId(Date.now()),
        });
      }, 350);
    }
  };
  window.addEventListener('musedesk:ws-envelope', onEnv);
  const timer = setTimeout(cleanup, 15000);
}

export function FirstSquadAhaCard({
  activeHost, activeWorkspace, creatingGroup, createGroupError,
  onCreateGroup, onClearCreateGroupError, onSwitchToStarterWizard, onSkipToManual,
}: FirstSquadAhaCardProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const [selectedPromptId, setSelectedPromptId] = useState(FIRST_SQUAD_STARTER_PROMPTS[0].id);
  const firstReady = getFirstReadyEngine(activeHost) || 'Antigravity';
  const engineDisplay = getEngineDisplayName(activeHost, firstReady);
  const activeStarter = FIRST_SQUAD_STARTER_PROMPTS.find((p) => p.id === selectedPromptId) || FIRST_SQUAD_STARTER_PROMPTS[0];

  const handleLaunch = () => {
    if (creatingGroup) return;
    onClearCreateGroupError?.();
    const payload = buildFirstSquadGroupPayload(isEn);
    const starterText = isEn ? activeStarter.promptEn : activeStarter.promptZh;
    const ok = onCreateGroup(
      payload.groupName, [], '', activeWorkspace?.rootPath || undefined, payload.workflow, payload.autoHirePresets,
    );
    if (ok) scheduleAutoSendOnGroupCreated(starterText);
  };

  return (
    <div data-testid="first-squad-aha-card" className="mx-auto w-full max-w-[600px] rounded-[26px] border border-[var(--accent)]/35 bg-[var(--surface-solid)] p-5 text-left shadow-[0_20px_50px_-22px_rgba(0,0,0,0.2)] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
          <Sparkles size={12} />
          <span>{pick('首次体验 · 1 键拉起 3 人 AI 协作小组', 'First Launch · 1-Click 3-Agent AI Squad')}</span>
        </div>
        <span className="rounded-full bg-emerald-500/14 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
          {pick(`已就绪：${engineDisplay}`, `Ready: ${engineDisplay}`)}
        </span>
      </div>

      <h2 className="mt-3 text-[19px] font-bold tracking-tight text-[var(--ink)]">
        {pick('不用一个一个建，直接让 3 位 AI 员工协同开工', 'Skip manual setup — launch a 3-agent squad in one click')}
      </h2>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {[
          [pick('产品经理', 'PM'), pick('定范围与验收', 'Scope & specs')],
          [pick('全栈开发', 'Full-Stack'), pick('出方案并落地', 'Build & test')],
          [pick('代码审查', 'Reviewer'), pick('把关边界隐患', 'Review & guard')],
        ].map(([title, sub]) => (
          <div key={title} className="rounded-2xl bg-[var(--fill-2)] px-3 py-2.5">
            <div className="flex items-center gap-1 text-xs font-bold text-[var(--ink)]"><Users size={12} className="text-[var(--accent)]" /><span>{title}</span></div>
            <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">{sub}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 space-y-2">
        <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('选一条开场任务（建群后自动发出）：', 'Pick your first collaborative task (sent automatically):')}</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {FIRST_SQUAD_STARTER_PROMPTS.map((item) => {
            const active = item.id === activeStarter.id;
            return (
              <button
                key={item.id} type="button" data-testid={`first-squad-prompt-${item.id}`} onClick={() => setSelectedPromptId(item.id)}
                className={`rounded-2xl border p-3 text-left transition ${
                  active ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50' : 'border-[var(--sep)] bg-[var(--fill-2)]/60 hover:bg-[var(--fill-2)]'
                }`}
              >
                <div className="text-xs font-bold text-[var(--ink)]">{isEn ? item.labelEn : item.labelZh}</div>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--ink-2)]">{isEn ? item.promptEn : item.promptZh}</p>
              </button>
            );
          })}
        </div>
      </div>

      {createGroupError && (
        <div role="alert" className="mt-3 flex items-start gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
          <AlertCircle size={14} className="mt-0.5 shrink-0" /><span>{createGroupError}</span>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button" data-testid="first-squad-launch-btn" disabled={creatingGroup} onClick={handleLaunch}
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-xs font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition hover:brightness-110 disabled:opacity-45"
        >
          {creatingGroup ? <Loader2 size={14} className="animate-spin" /> : <Rocket size={14} />}
          <span>{creatingGroup ? pick('正在组建 3 人小组…', 'Launching 3-Agent Squad…') : pick('1 键组建小组并立刻开干', 'Launch Squad & Start Task')}</span>
        </button>
        <div className="flex items-center gap-3 text-xs">
          <button type="button" onClick={onSwitchToStarterWizard} className="font-semibold text-[var(--accent)] hover:underline">
            {pick('换其他预设团队', 'More templates')}
          </button>
          <button type="button" onClick={onSkipToManual} className="text-[var(--ink-2)] hover:text-[var(--ink)]">
            {pick('手动创建单个 Agent', 'Create manually')}
          </button>
        </div>
      </div>
    </div>
  );
}
