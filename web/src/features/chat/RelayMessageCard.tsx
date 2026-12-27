import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { ArrowUpRight, Forward, Paperclip, Send } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { isLocalImageExt } from '@/lib/workspaceFiles';
import { MarkdownBody } from '@/components/MarkdownBody';
import type { Agent, ChatMessage, ReferencedLocalFile, RelayReceipt, Thread } from '@/types/musedesk';

function basenameOf(p: string): string {
  const norm = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export function RelayIncomingMessageCard({
  message,
  threads,
  hostAgents,
  isSimple,
  renderRefFileIcon,
  onJumpThread,
  onOpenLocalImage,
  onOpenLocalFile,
}: {
  message: ChatMessage;
  threads: Thread[];
  hostAgents: Agent[];
  isSimple: boolean;
  renderRefFileIcon: (file: ReferencedLocalFile, size?: number) => ReactNode;
  onJumpThread: (threadId: string) => void;
  onOpenLocalImage: (path: string) => void;
  onOpenLocalFile: (path: string) => void;
}) {
  const { pick } = useT();
  const meta = message.relayMeta;
  if (!meta) return null;
  const isHandoff = meta.mode === 'handoff';
  const sourceExists = Boolean(meta.fromThreadId && threads.some((th) => th.id === meta.fromThreadId));
  const artifacts = meta.artifactPaths ?? [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex w-full min-w-0 justify-start hover:z-10"
    >
      <div className="w-full max-w-[min(620px,92%)] overflow-hidden rounded-[20px] rounded-tl-md border border-[var(--sep)] bg-[var(--surface-solid)] shadow-xs">
        <div
          data-testid="relay-source-banner"
          data-relay-mode={meta.mode}
          className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 text-xs ${
            isHandoff
              ? 'border-indigo-500/20 bg-indigo-500/[0.08] text-indigo-800 dark:border-indigo-400/22 dark:bg-indigo-500/16 dark:text-indigo-200'
              : 'border-sky-500/18 bg-sky-500/[0.08] text-sky-800 dark:border-sky-400/20 dark:bg-sky-500/14 dark:text-sky-200'
          }`}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 leading-snug">
            {isHandoff ? <Forward size={13} className="mr-0.5 shrink-0" /> : <Send size={12.5} className="mr-0.5 shrink-0" />}
            <span>{isHandoff ? pick('来自「', 'Task handoff from "') : pick('来自「', 'Sync notice from "')}</span>
            {sourceExists ? (
              <button
                type="button"
                data-testid="relay-source-link"
                onClick={() => onJumpThread(meta.fromThreadId)}
                className="inline-flex items-center gap-0.5 font-semibold underline decoration-current/40 underline-offset-2 transition hover:decoration-current"
              >
                <span>{meta.fromAgentName}</span>
                <ArrowUpRight size={11.5} className="shrink-0" />
              </button>
            ) : (
              <span data-testid="relay-source-link" title={pick('来源会话已移除', 'Source thread removed')} className="font-semibold">
                {meta.fromAgentName}
              </span>
            )}
            <span>
              {isHandoff
                ? pick('」的正式转交 · 受用户委托派活', '" · Delegated on your behalf')
                : pick('」的同步通知 · 受用户委托转达', '" · Relayed on your behalf')}
            </span>
          </div>
          {!isSimple && (
            <span
              data-testid="relay-banner-hop"
              className="shrink-0 rounded-full bg-[var(--surface-solid)]/90 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10"
            >
              Hop {meta.hopCount}/2
            </span>
          )}
        </div>
        <div className="px-4 py-3">
          <MarkdownBody
            text={message.text}
            agentNames={hostAgents.map((a) => a.name).filter(Boolean)}
            onOpenLocalImage={onOpenLocalImage}
            onOpenLocalFile={onOpenLocalFile}
          />
        </div>
        {artifacts.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/45 px-3.5 py-2.5">
            {artifacts.map((artPath, artIdx) => {
              const fileName = basenameOf(artPath);
              const isImg = isLocalImageExt(fileName);
              return (
                <button
                  key={`${artPath}-${artIdx}`}
                  type="button"
                  data-testid="relay-artifact-pill"
                  title={isSimple ? fileName : artPath}
                  onClick={() => (isImg ? onOpenLocalImage(artPath) : onOpenLocalFile(artPath))}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/[0.08] px-2.5 py-1 text-xs font-medium text-emerald-800 transition hover:bg-emerald-500/14 dark:border-emerald-400/25 dark:bg-emerald-500/14 dark:text-emerald-200"
                >
                  {renderRefFileIcon({ path: artPath, name: fileName, isImage: isImg }, 12)}
                  <span className="max-w-[200px] truncate">{fileName}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </motion.div>
  );
}

export function RelayReceiptList({
  receipts,
  threads,
  isSimple,
  onJumpThread,
}: {
  receipts: RelayReceipt[];
  threads: Thread[];
  isSimple: boolean;
  onJumpThread: (threadId: string) => void;
}) {
  const { pick } = useT();

  return (
    <div className="mt-1 flex w-full max-w-[min(560px,92%)] flex-col gap-1.5">
      {receipts.map((rcpt) => {
        const isHandoff = rcpt.mode === 'handoff';
        const targetExists = threads.some((th) => th.id === rcpt.targetThreadId);
        return (
          <div
            key={rcpt.id}
            data-testid="relay-receipt-card"
            data-relay-mode={rcpt.mode}
            className={`rounded-2xl border px-3.5 py-2.5 ${
              isHandoff
                ? 'border-indigo-500/24 bg-indigo-500/[0.06] dark:border-indigo-400/25 dark:bg-indigo-500/12'
                : 'border-sky-500/22 bg-sky-500/[0.06] dark:border-sky-400/22 dark:bg-sky-500/10'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                className={`flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold ${
                  isHandoff ? 'text-indigo-800 dark:text-indigo-200' : 'text-sky-800 dark:text-sky-200'
                }`}
              >
                {isHandoff ? <Forward size={13} className="shrink-0" /> : <Send size={12.5} className="shrink-0" />}
                <span className="min-w-0 truncate">
                  {isHandoff
                    ? pick(`已转交 ${rcpt.targetName}`, `Handed off to ${rcpt.targetName}`)
                    : pick(`已通知 ${rcpt.targetName}`, `Notified ${rcpt.targetName}`)}
                </span>
                {rcpt.targetType === 'group' && (
                  <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                    {pick('群聊', 'Group')}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!isSimple && (
                  <span
                    data-testid="relay-receipt-hop"
                    className="rounded-full bg-[var(--surface-solid)]/90 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10"
                  >
                    Hop {rcpt.hopCount}/2
                  </span>
                )}
                {targetExists ? (
                  <button
                    type="button"
                    data-testid="relay-receipt-jump"
                    onClick={() => onJumpThread(rcpt.targetThreadId)}
                    className="inline-flex h-7.5 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-[11.5px] font-semibold text-[#005ec2] ring-1 ring-[var(--accent)]/20 transition hover:bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                  >
                    <span>{pick('前往查看', 'View thread')}</span>
                    <ArrowUpRight size={12} />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    data-testid="relay-receipt-jump"
                    className="inline-flex h-7.5 shrink-0 cursor-not-allowed items-center rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-3)]"
                  >
                    {pick('会话已不存在', 'Thread removed')}
                  </button>
                )}
              </div>
            </div>
            {rcpt.summary && (
              <p className="mt-1.5 line-clamp-2 break-words text-xs leading-relaxed text-[var(--ink-2)]">{rcpt.summary}</p>
            )}
            {((rcpt.artifactCount ?? 0) > 0 || (rcpt.mentionNames && rcpt.mentionNames.length > 0)) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-3)]">
                {(rcpt.artifactCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Paperclip size={11} />
                    {pick(
                      `附 ${rcpt.artifactCount} 个文件`,
                      rcpt.artifactCount === 1 ? '1 file' : `${rcpt.artifactCount} files`,
                    )}
                  </span>
                )}
                {rcpt.mentionNames && rcpt.mentionNames.length > 0 && (
                  <span>{pick(`已 @ ${rcpt.mentionNames.join('、')}`, `Mentioned ${rcpt.mentionNames.join(', ')}`)}</span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
