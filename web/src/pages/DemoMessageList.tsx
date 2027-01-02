import { ArrowRight, Check, Copy, ShieldCheck, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import type { Agent, Thread } from '@/types/musedesk';
import type { DemoQuickBranch, DemoSpaceProfile } from './demo/demoTypes';
import type { DemoScenarioSeed } from './demoScenarioData';

export interface DemoMessageListProps {
  messages: Thread['messages'];
  approvalMeta: DemoScenarioSeed['approvalMeta'];
  copiedMsgId: string | null;
  quickBranches?: DemoQuickBranch[];
  activeSpace?: DemoSpaceProfile;
  agentById: (id: string) => Agent | undefined;
  onCopyMessage: (msgId: string, text: string) => void;
  onApprove: (idx: number, allow: boolean) => void;
  onRunBranch?: (branch: DemoQuickBranch) => void;
  pick: (zh: string, en: string) => string;
}

export function DemoMessageList({
  messages,
  approvalMeta,
  copiedMsgId,
  quickBranches = [],
  activeSpace,
  agentById,
  onCopyMessage,
  onApprove,
  onRunBranch,
  pick,
}: DemoMessageListProps) {
  return (
    <div className="flex-1 overflow-y-auto px-4 pt-5 pb-6 sm:px-6">
      <div className="mx-auto flex max-w-[780px] flex-col gap-3.5">
        {activeSpace && (
          <div
            data-testid="demo-space-isolation-banner"
            className="rounded-2xl border border-emerald-500/30 bg-emerald-500/8 px-4 py-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
                <ShieldCheck size={14} />
                {activeSpace.name}
              </span>
              <span className="font-mono text-[11px] text-[var(--ink-2)]">{activeSpace.gitAuthor}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--ink-2)]">
              <span>{pick('目录：', 'Root: ')}{activeSpace.workspacePath}</span>
              <span>{pick('记忆库：', 'DB: ')}{activeSpace.sqliteDb}</span>
            </div>
            <p className="mt-1 text-[11.5px] text-[var(--ink-2)]">{activeSpace.memoryTag} · {activeSpace.sampleNote}</p>
          </div>
        )}

        {messages.map((m, i) => {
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
          const isDeliverable = m.text.startsWith('【定稿') || m.text.startsWith('[Final]');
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
                        onClick={() => onCopyMessage(m.id, m.text)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)] sm:min-h-0"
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
                      <div className="text-xs font-semibold text-amber-500">{approvalMeta.title}</div>
                      <div className="mt-0.5 text-xs text-[var(--ink-2)]">{m.approval.cmd}</div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => onApprove(i, false)}
                        className="min-h-[44px] rounded-full bg-[var(--fill)] px-4 text-xs font-semibold sm:h-8 sm:min-h-0 sm:px-3.5"
                      >
                        {approvalMeta.rejectLabel}
                      </button>
                      <button
                        type="button"
                        data-track="cta_showcase_approve"
                        onClick={() => onApprove(i, true)}
                        className="min-h-[44px] rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white sm:h-8 sm:min-h-0 sm:px-3.5"
                      >
                        {approvalMeta.approveLabel}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {quickBranches.length > 0 && onRunBranch && (
          <div className="mt-2 flex flex-wrap items-center gap-2 pt-2">
            <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--ink-2)]">
              <Sparkles size={12} className="text-[var(--accent)]" />
              {pick('试试场景追问分支：', 'Try a scenario follow-up:')}
            </span>
            {quickBranches.map((branch) => (
              <button
                key={branch.id}
                type="button"
                data-testid={`demo-branch-${branch.id}`}
                onClick={() => onRunBranch(branch)}
                className="rounded-full border border-[var(--accent)]/35 bg-[var(--accent-soft)]/60 px-3 py-1.5 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
              >
                {branch.label}
              </button>
            ))}
          </div>
        )}

        <div
          data-testid="demo-free-local-cta"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3 text-xs"
        >
          <span className="text-[var(--ink-2)]">
            {pick('纯免费 · 接入我的电脑（支持本机 CLI / Ollama / 国产 Key，数据 100% 留在本机）', '100% Free · Connect your computer (local CLIs / Ollama / API keys, zero cloud lock-in)')}
          </span>
          <Link
            to="/app"
            className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 py-1.5 font-semibold text-white hover:brightness-110"
          >
            <span>{pick('免费进入工作台', 'Open Free Workbench')}</span>
            <ArrowRight size={12} />
          </Link>
        </div>
      </div>
    </div>
  );
}
