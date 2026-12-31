import { Check, Copy } from 'lucide-react';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import type { Agent, Thread } from '@/types/musedesk';
import type { DemoScenarioSeed } from './demoScenarioData';

export interface DemoMessageListProps {
  messages: Thread['messages'];
  approvalMeta: DemoScenarioSeed['approvalMeta'];
  copiedMsgId: string | null;
  agentById: (id: string) => Agent | undefined;
  onCopyMessage: (msgId: string, text: string) => void;
  onApprove: (idx: number, allow: boolean) => void;
  pick: (zh: string, en: string) => string;
}

export function DemoMessageList({
  messages,
  approvalMeta,
  copiedMsgId,
  agentById,
  onCopyMessage,
  onApprove,
  pick,
}: DemoMessageListProps) {
  return (
    <div className="flex-1 overflow-y-auto px-4 pt-6 pb-36 sm:px-6">
      <div className="mx-auto flex max-w-[780px] flex-col gap-3.5">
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
      </div>
    </div>
  );
}
