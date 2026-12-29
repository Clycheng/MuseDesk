import { useState, type ReactNode } from 'react';
import { ArrowLeft, Check, Copy, FileText, Loader2, MessageSquareText } from 'lucide-react';
import type { WorkspaceDocHit, WorkspaceMessageHit } from '@/features/search/workspaceSearchClient';
import { useT } from '@/lib/i18n';

export interface CommandPaletteRemoteSectionProps {
  query: string;
  loading: boolean;
  error: string | null;
  messages: WorkspaceMessageHit[];
  docs: WorkspaceDocHit[];
  activeDoc: WorkspaceDocHit | null;
  isMemberScope: boolean;
  onSelectMessage: (hit: WorkspaceMessageHit) => void;
  onSelectDoc: (doc: WorkspaceDocHit) => void;
  onCloseDoc: () => void;
}

export function renderHighlightedQuery(text: string, query: string): ReactNode {
  const clean = query.trim();
  if (!clean || !text) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = clean.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  while (cursor < text.length) {
    const idx = lowerText.indexOf(lowerQuery, cursor);
    if (idx < 0) { parts.push(text.slice(cursor)); break; }
    if (idx > cursor) parts.push(text.slice(cursor, idx));
    parts.push(
      <mark key={key++} className="rounded bg-amber-300/50 px-0.5 text-inherit dark:bg-amber-400/30">
        {text.slice(idx, idx + clean.length)}
      </mark>,
    );
    cursor = idx + clean.length;
  }
  return parts;
}

function formatHitTime(ts: number): string {
  if (!ts || ts <= 0) return '';
  const d = new Date(ts < 1e12 ? ts * 1000 : ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function CommandPaletteRemoteSection({
  query, loading, error, messages, docs, activeDoc, isMemberScope, onSelectMessage, onSelectDoc, onCloseDoc,
}: CommandPaletteRemoteSectionProps) {
  const { pick } = useT();
  const [copied, setCopied] = useState(false);

  if (!query.trim()) return null;

  if (activeDoc) {
    const handleCopy = async () => {
      try {
        await navigator.clipboard?.writeText(`${activeDoc.title}\n\n${activeDoc.summary}`);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      } catch {
        // Ignore clipboard denial
      }
    };
    return (
      <div data-testid="palette-doc-preview" className="mt-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/75 p-3.5">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] pb-2">
          <button
            type="button"
            data-testid="palette-doc-preview-back"
            onClick={onCloseDoc}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
          >
            <ArrowLeft size={12} />
            <span>{pick('返回结果', 'Back')}</span>
          </button>
          <div className="flex items-center gap-1.5">
            {activeDoc.sourceEngine && (
              <span className="rounded bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                {activeDoc.sourceEngine}
              </span>
            )}
            <button
              type="button"
              data-testid="palette-doc-preview-copy"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-solid)] px-2 py-1 text-xs font-medium text-[var(--ink)] ring-1 ring-[var(--sep)] transition hover:border-[var(--accent)]"
            >
              {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
              <span>{copied ? pick('已复制', 'Copied') : pick('复制摘要', 'Copy')}</span>
            </button>
          </div>
        </div>
        <h3 className="mt-2.5 text-sm font-bold text-[var(--ink)]">{renderHighlightedQuery(activeDoc.title, query)}</h3>
        <p className="mt-1.5 max-h-44 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-[var(--ink-2)]">
          {activeDoc.summary ? renderHighlightedQuery(activeDoc.summary, query) : pick('暂无摘要内容', 'No summary available')}
        </p>
      </div>
    );
  }

  return (
    <div data-testid="palette-remote-section" className="mt-2 space-y-2.5 border-t border-[var(--sep)] pt-2">
      {loading && (
        <div data-testid="palette-remote-loading" className="flex items-center gap-2 px-3 py-1.5 text-xs text-[var(--ink-3)]">
          <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
          <span>{pick('正在检索空间聊天与文档…', 'Searching workspace messages & docs…')}</span>
        </div>
      )}
      {!loading && error && (
        <div data-testid="palette-remote-error" className="px-3 py-1 text-xs text-amber-600 dark:text-amber-300">
          {error === 'offline'
            ? pick('主机离线，仅展示本地会话匹配', 'Host offline; showing local matches only')
            : pick(`检索未完成：${error}`, `Search unavailable: ${error}`)}
        </div>
      )}
      {messages.length > 0 && (
        <div data-testid="palette-messages-section">
          <div className="mb-1 flex items-center justify-between px-3 text-[11px] font-semibold text-[var(--ink-3)]">
            <span className="inline-flex items-center gap-1"><MessageSquareText size={12} /><span>{pick('聊天记录', 'Messages')}</span></span>
            <span>{isMemberScope ? pick('已授权本地缓存', 'Authorized cache') : `${messages.length}`}</span>
          </div>
          <div className="space-y-0.5">
            {messages.map((hit) => (
              <button
                key={`${hit.threadId}:${hit.dbId || hit.messageId}`}
                type="button"
                data-testid="palette-message-hit"
                data-message-db-id={hit.dbId || undefined}
                data-thread-id={hit.threadId}
                onClick={() => onSelectMessage(hit)}
                className="flex w-full flex-col gap-0.5 rounded-xl px-3 py-2 text-left transition hover:bg-[var(--fill-2)]"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-semibold text-[var(--ink)]">
                    {hit.threadName || hit.threadId}
                    {hit.sender && <span className="ml-1.5 font-normal text-[var(--ink-3)]">· {hit.sender === 'user' ? pick('我', 'Me') : hit.sender}</span>}
                  </span>
                  {hit.ts > 0 && <span className="shrink-0 text-[10.5px] text-[var(--ink-3)]">{formatHitTime(hit.ts)}</span>}
                </div>
                <p className="line-clamp-2 text-xs leading-relaxed text-[var(--ink-2)]">{renderHighlightedQuery(hit.snippet, query)}</p>
              </button>
            ))}
          </div>
        </div>
      )}
      {docs.length > 0 && (
        <div data-testid="palette-docs-section">
          <div className="mb-1 flex items-center justify-between px-3 text-[11px] font-semibold text-[var(--ink-3)]">
            <span className="inline-flex items-center gap-1"><FileText size={12} /><span>{pick('共享文档', 'Shared Docs')}</span></span>
            <span>{docs.length}</span>
          </div>
          <div className="space-y-0.5">
            {docs.map((doc) => (
              <button
                key={doc.id}
                type="button"
                data-testid="palette-doc-hit"
                data-doc-id={doc.id}
                onClick={() => onSelectDoc(doc)}
                className="flex w-full flex-col gap-0.5 rounded-xl px-3 py-2 text-left transition hover:bg-[var(--fill-2)]"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-semibold text-[var(--ink)]">{renderHighlightedQuery(doc.title, query)}</span>
                  {doc.sourceEngine && (
                    <span className="shrink-0 rounded bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">{doc.sourceEngine}</span>
                  )}
                </div>
                {doc.summary && <p className="line-clamp-2 text-xs leading-relaxed text-[var(--ink-2)]">{renderHighlightedQuery(doc.summary, query)}</p>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
