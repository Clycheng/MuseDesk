import { Filter, Hash, Search, WrapText, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import { isImeComposingKeyEvent } from '@/lib/imeGuard';
import { buildTextSourceView, formatSourceLineCount, splitHighlightSegments } from './localTextSourceLogic';

export interface LocalTextSourceViewerProps {
  text: string;
  fileKey: string;
}

export function LocalTextSourceViewer({ text, fileKey }: LocalTextSourceViewerProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const [query, setQuery] = useState('');
  const [onlyMatches, setOnlyMatches] = useState(false);
  const [showLineNumbers, setShowLineNumbers] = useState(true);
  const [wrapped, setWrapped] = useState(false);

  useEffect(() => { setQuery(''); setOnlyMatches(false); }, [fileKey]);
  const view = useMemo(() => buildTextSourceView({ text, query, onlyMatches }), [text, query, onlyMatches]);

  const hasQuery = view.activeQuery.length > 0;
  const shownCount = view.visibleLines.length;

  return (
    <div data-testid="local-text-source-viewer" className="flex flex-col overflow-hidden rounded-2xl border border-white/8 bg-[#12141c] text-zinc-100">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#181b25] px-3 py-2 text-[11.5px]">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="relative flex min-w-[160px] max-w-[300px] flex-1 items-center">
            <Search size={12} className="pointer-events-none absolute left-2.5 text-zinc-400" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="source-search-input"
              data-source-search-has-query={query.length > 0 ? 'true' : undefined}
              onKeyDown={(e) => {
                if (!isImeComposingKeyEvent(e) && e.key === 'Escape' && query.length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent?.stopImmediatePropagation?.();
                  setQuery('');
                }
              }}
              placeholder={pick('搜索文件内容…', 'Search in file…')}
              aria-label={pick('搜索文件内容…', 'Search in file…')}
              className="h-7 w-full rounded-full border border-white/10 bg-white/6 pr-7 pl-7 text-xs text-zinc-100 placeholder:text-zinc-400 focus:border-[var(--accent)] focus:outline-none"
            />
            {query.length > 0 && (
              <button
                type="button"
                data-testid="source-search-clear-btn"
                onClick={() => setQuery('')}
                title={pick('清空搜索', 'Clear search')}
                aria-label={pick('清空搜索', 'Clear search')}
                className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <X size={11} aria-hidden="true" />
              </button>
            )}
          </div>
          <span data-testid="source-line-count" className="shrink-0 rounded-full bg-white/8 px-2 py-0.5 font-mono text-[10.5px] text-zinc-300 tabular-nums">
            {hasQuery
              ? `${view.matchedLineCount} / ${formatSourceLineCount(view.totalLines, isZh)}`
              : formatSourceLineCount(view.totalLines, isZh)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {hasQuery && (
            <button
              type="button"
              data-testid="source-only-matches-btn"
              aria-pressed={onlyMatches}
              onClick={() => setOnlyMatches((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition ${
                onlyMatches ? 'bg-[var(--accent)] text-white' : 'bg-white/8 text-zinc-300 hover:bg-white/14 hover:text-white'
              }`}
            >
              <Filter size={11} aria-hidden="true" />
              <span>{pick('仅看匹配行', 'Matches only')}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="source-line-numbers-btn"
            aria-pressed={showLineNumbers}
            onClick={() => setShowLineNumbers((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition ${
              showLineNumbers ? 'bg-white/18 text-white' : 'bg-white/8 text-zinc-400 hover:bg-white/14 hover:text-zinc-100'
            }`}
          >
            <Hash size={11} aria-hidden="true" />
            <span>{pick('行号', 'Lines')}</span>
          </button>
          <button
            type="button"
            data-testid="source-wrap-btn"
            aria-pressed={wrapped}
            onClick={() => setWrapped((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition ${
              wrapped ? 'bg-white/18 text-white' : 'bg-white/8 text-zinc-400 hover:bg-white/14 hover:text-zinc-100'
            }`}
          >
            <WrapText size={11} aria-hidden="true" />
            <span>{wrapped ? pick('取消换行', 'Unwrap') : pick('自动换行', 'Wrap lines')}</span>
          </button>
        </div>
      </div>

      {view.truncatedCount > 0 && (
        <div data-testid="source-truncated-banner" role="status" className="border-b border-amber-400/20 bg-amber-500/12 px-3.5 py-1.5 text-[11px] font-medium text-amber-200">
          {pick(
            `文件较大，已展示前 ${shownCount} 行（其余 ${view.truncatedCount} 行可通过搜索过滤或下载查看）`,
            `Large file: showing first ${shownCount} lines (${view.truncatedCount} omitted — filter by search or download)`,
          )}
        </div>
      )}

      {hasQuery && view.matchedLineCount === 0 ? (
        <div data-testid="source-empty-matches" className="flex flex-col items-center justify-center gap-2.5 px-4 py-10 text-center text-xs text-zinc-400">
          <span>{pick('未找到匹配行，请更换关键词或清空搜索', 'No matching lines — try another keyword or clear search')}</span>
          <button
            type="button"
            onClick={() => { setQuery(''); setOnlyMatches(false); }}
            className="inline-flex h-7 items-center rounded-full bg-white/10 px-3 text-[11.5px] font-medium text-zinc-100 hover:bg-white/18"
          >
            {pick('清空搜索', 'Clear search')}
          </button>
        </div>
      ) : (
        <pre
          data-testid="file-source-pre"
          className={`overflow-x-auto p-4 font-mono text-[12.5px] leading-relaxed text-zinc-100 ${wrapped ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'}`}
        >
          <code>
            {view.visibleLines.map((item) => (
              <div key={item.lineNumber} className={`flex ${item.matched ? 'bg-amber-400/10' : ''}`}>
                {showLineNumbers && (
                  <span aria-hidden="true" className="w-11 shrink-0 select-none pr-3 text-right text-zinc-500 tabular-nums">
                    {item.lineNumber}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  {hasQuery
                    ? splitHighlightSegments(item.text, view.activeQuery).map((seg, idx) =>
                        seg.match ? (
                          <mark key={idx} className="rounded-xs bg-amber-400/35 px-0.5 text-amber-100">
                            {seg.text}
                          </mark>
                        ) : (
                          <span key={idx}>{seg.text}</span>
                        ),
                      )
                    : item.text || ' '}
                </span>
              </div>
            ))}
          </code>
        </pre>
      )}
    </div>
  );
}
