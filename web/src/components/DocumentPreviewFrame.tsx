import { useMemo, useRef, useState } from 'react';
import { Columns2, ListTree, PanelRightClose } from 'lucide-react';
import { MarkdownBody } from '@/components/MarkdownBody';
import { extractMarkdownHeadings, type MarkdownHeading } from '@/components/markdownHelpers';
import { useT } from '@/lib/i18n';

export interface DocumentPreviewFrameProps {
  content: string;
  currentFilePath?: string;
  workspaceRoot?: string;
  agentNames?: string[];
  onOpenLocalImage?: (localPath: string) => void;
  onOpenLocalFile?: (localPath: string) => void;
  wide?: boolean;
  onWideChange?: (wide: boolean) => void;
  defaultWide?: boolean;
  className?: string;
}

function jumpToHeading(container: HTMLElement | null, headingId: string): void {
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(headingId)
      : headingId.replace(/"/g, '\\"');
  const target =
    container?.querySelector<HTMLElement>(`[id="${escaped}"]`) ??
    (typeof document !== 'undefined' ? document.getElementById(headingId) : null);
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function TocItemList({
  headings,
  activeId,
  onSelect,
}: {
  headings: MarkdownHeading[];
  activeId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <ul className="space-y-0.5">
      {headings.map((h) => {
        const isActive = activeId === h.id;
        const indentClass = h.level === 3 ? 'pl-5' : h.level === 2 ? 'pl-2.5' : 'pl-1';
        return (
          <li key={h.id}>
            <button
              type="button"
              onClick={() => onSelect(h.id)}
              title={h.text}
              className={`block w-full truncate rounded-lg py-1 pr-2 text-left text-[12px] transition ${indentClass} ${
                isActive
                  ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                  : 'text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
              }`}
            >
              {h.text}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function DocumentPreviewFrame({
  content,
  currentFilePath,
  workspaceRoot,
  agentNames,
  onOpenLocalImage,
  onOpenLocalFile,
  wide,
  onWideChange,
  defaultWide = false,
  className = '',
}: DocumentPreviewFrameProps) {
  const { pick } = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const [internalWide, setInternalWide] = useState(defaultWide);
  const [tocOpen, setTocOpen] = useState(true);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  const isWide = typeof wide === 'boolean' ? wide : internalWide;
  const setWide = (next: boolean) => {
    if (onWideChange) {
      onWideChange(next);
    } else {
      setInternalWide(next);
    }
  };

  const headings = useMemo(() => extractMarkdownHeadings(content), [content]);
  const hasToc = headings.length >= 2;

  const handleSelectHeading = (id: string) => {
    setActiveHeadingId(id);
    jumpToHeading(containerRef.current, id);
  };

  return (
    <div
      ref={containerRef}
      data-testid="document-preview-frame"
      data-doc-width={isWide ? 'wide' : 'standard'}
      className={`mx-auto w-full transition-[max-width] duration-200 ${
        isWide ? 'max-w-[1160px]' : 'max-w-[820px]'
      } ${className}`}
    >
      {/* Reading Toolbar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {hasToc && (
            <button
              type="button"
              data-testid="doc-toc-toggle"
              onClick={() => setTocOpen((v) => !v)}
              aria-expanded={tocOpen}
              className={`inline-flex h-7.5 items-center gap-1.5 rounded-full px-3 text-[11.5px] font-semibold transition ${
                tocOpen
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/25'
                  : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'
              }`}
            >
              {tocOpen ? <PanelRightClose size={13} /> : <ListTree size={13} />}
              <span>
                {pick(`目录 (${headings.length})`, `Outline (${headings.length})`)}
              </span>
            </button>
          )}
        </div>

        <button
          type="button"
          data-testid="doc-width-toggle"
          onClick={() => setWide(!isWide)}
          title={
            isWide
              ? pick('切换至标准阅读宽度 (820px)', 'Switch to standard reading width (820px)')
              : pick('切换至宽屏阅读宽度 (1160px)', 'Switch to wide reading width (1160px)')
          }
          className="inline-flex h-7.5 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-[11.5px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
        >
          <Columns2 size={13} />
          <span>{isWide ? pick('宽屏 (1160px)', 'Wide (1160px)') : pick('标准 (820px)', 'Standard (820px)')}</span>
        </button>
      </div>

      {/* Document Content + Optional Collapsible TOC Rail */}
      <div className={`flex flex-col gap-4 ${hasToc && tocOpen ? 'lg:flex-row lg:items-start' : ''}`}>
        {hasToc && tocOpen && (
          <nav
            aria-label={pick('文档目录', 'Document outline')}
            data-testid="doc-toc-rail"
            className="order-1 shrink-0 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/55 p-3 lg:sticky lg:top-2 lg:order-2 lg:max-h-[70vh] lg:w-56 lg:overflow-y-auto"
          >
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-semibold tracking-wide text-[var(--ink-3)] uppercase">
              <ListTree size={12} />
              <span>{pick('目录导航', 'Contents')}</span>
            </div>
            <TocItemList
              headings={headings}
              activeId={activeHeadingId}
              onSelect={handleSelectHeading}
            />
          </nav>
        )}

        <article className="order-2 min-w-0 flex-1 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-xs sm:p-7 lg:order-1">
          <MarkdownBody
            text={content}
            variant="document"
            agentNames={agentNames}
            currentFilePath={currentFilePath}
            workspaceRoot={workspaceRoot}
            onOpenLocalImage={onOpenLocalImage}
            onOpenLocalFile={onOpenLocalFile}
          />
        </article>
      </div>
    </div>
  );
}
