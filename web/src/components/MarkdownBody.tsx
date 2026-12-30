import type { ReactNode } from 'react';
import { MermaidBlock } from '@/components/MermaidBlock';
import {
  createHeadingSlugger,
  isTableSeparator,
  parseTableAlignments,
  splitCodeSegments,
  splitTableRow,
} from '@/components/markdownHelpers';
import { MarkdownTableBlock } from './MarkdownTableBlock';
import {
  CodeBlock,
  type InlineContext,
  renderHeadingBlock,
  renderInline,
} from './markdownInlineRenderer';

const TASK_ITEM_RE = /^\[([ xX])\]\s+(.*)$/;
const BLOCK_START_RE = /^(#{1,4}\s+|[-*_]{3,}$|>\s?|>\s*|\d+\.\s+|[-*•]\s+|⚠)/;

export interface MarkdownBodyProps {
  text: string;
  agentNames?: string[];
  variant?: 'chat' | 'document';
  currentFilePath?: string;
  workspaceRoot?: string;
  onOpenLocalImage?: (localPath: string) => void;
  onOpenLocalFile?: (localPath: string) => void;
}

export function MarkdownBody({
  text,
  agentNames = [],
  variant = 'chat',
  currentFilePath,
  workspaceRoot,
  onOpenLocalImage,
  onOpenLocalFile,
}: MarkdownBodyProps) {
  const isDoc = variant === 'document';
  const segments = splitCodeSegments(text);
  const nextSlug = createHeadingSlugger();
  const inlineCtx: InlineContext = {
    agentNames,
    currentFilePath,
    workspaceRoot,
    onOpenLocalImage,
    onOpenLocalFile,
  };

  return (
    <div
      data-markdown-variant={variant}
      className={
        isDoc
          ? 'space-y-3 text-[15px] leading-[1.75] break-words text-[var(--ink)]'
          : 'space-y-2 text-[14.5px] leading-[1.68] break-words'
      }
    >
      {segments.map((seg, sIdx) => {
        if (seg.kind === 'code') {
          if (seg.lang.toLowerCase() === 'mermaid') {
            return <MermaidBlock key={`mmd-${sIdx}`} code={seg.code} streaming={seg.streaming} />;
          }
          return <CodeBlock key={`cb-${sIdx}`} lang={seg.lang} code={seg.code} />;
        }

        const lines = seg.raw.split('\n');
        const blocks: ReactNode[] = [];
        let i = 0;
        let bIdx = 0;

        while (i < lines.length) {
          const trimmed = lines[i].trim();

          if (!trimmed) {
            i++;
            continue;
          }

          if (/^([-*_]){3,}$/.test(trimmed)) {
            blocks.push(
              <hr
                key={`hr-${sIdx}-${bIdx++}`}
                className={isDoc ? 'my-4 border-0 border-t border-[var(--sep)]' : 'my-2.5 border-0 border-t border-[var(--sep)]'}
              />,
            );
            i++;
            continue;
          }

          const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
          if (hMatch) {
            const level = hMatch[1].length;
            const slug = level <= 3 ? nextSlug(hMatch[2]).id : undefined;
            blocks.push(renderHeadingBlock(level, hMatch[2], slug, `h-${sIdx}-${bIdx++}`, isDoc, inlineCtx));
            i++;
            continue;
          }

          if (trimmed === '>' || trimmed.startsWith('> ')) {
            const qLines: string[] = [];
            while (i < lines.length && (lines[i].trim() === '>' || lines[i].trim().startsWith('> '))) {
              qLines.push(lines[i].trim().replace(/^>\s?/, ''));
              i++;
            }
            const qKey = `q-${sIdx}-${bIdx++}`;
            blocks.push(
              <blockquote
                key={qKey}
                className={
                  isDoc
                    ? 'my-3 whitespace-pre-wrap rounded-r-xl border-l-[3px] border-[var(--accent)] bg-[var(--accent-soft)]/45 px-4 py-2.5 text-[13.5px] leading-relaxed text-[var(--ink-2)]'
                    : 'border-l-2 border-[var(--accent)]/50 pl-3 text-[13.5px] text-[var(--ink-2)]'
                }
              >
                {renderInline(qLines.join(isDoc ? '\n' : ' '), qKey, inlineCtx)}
              </blockquote>,
            );
            continue;
          }

          const olStartMatch = /^(\d+)\.\s+/.exec(trimmed);
          if (olStartMatch) {
            const startNum = Number(olStartMatch[1]) || 1;
            const items: string[] = [];
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
              i++;
            }
            const olKey = `ol-${sIdx}-${bIdx++}`;
            blocks.push(
              <ol key={olKey} start={startNum} className="list-decimal space-y-1.5 pl-5">
                {items.map((item, idx) => (
                  <li key={idx} className="pl-0.5">
                    {renderInline(item, `${olKey}-${idx}`, inlineCtx)}
                  </li>
                ))}
              </ol>,
            );
            continue;
          }

          if (/^[-*•]\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
              i++;
            }
            const allTasks = items.every((item) => TASK_ITEM_RE.test(item));
            const ulKey = `ul-${sIdx}-${bIdx++}`;
            blocks.push(
              <ul key={ulKey} className={allTasks ? 'list-none space-y-1.5 pl-1' : 'list-disc space-y-1.5 pl-5'}>
                {items.map((item, idx) => {
                  const taskMatch = TASK_ITEM_RE.exec(item);
                  if (taskMatch) {
                    const checked = taskMatch[1].toLowerCase() === 'x';
                    return (
                      <li key={idx} data-task-item="true" className={`flex list-none items-start gap-2 ${allTasks ? '' : '-ml-4'}`}>
                        <input type="checkbox" checked={checked} readOnly disabled className="mt-1 h-3.5 w-3.5 shrink-0 rounded accent-[var(--accent)]" />
                        <span className={checked ? 'text-[var(--ink-2)] line-through' : ''}>
                          {renderInline(taskMatch[2], `${ulKey}-${idx}`, inlineCtx)}
                        </span>
                      </li>
                    );
                  }
                  return (
                    <li key={idx} className="pl-0.5">
                      {renderInline(item, `${ulKey}-${idx}`, inlineCtx)}
                    </li>
                  );
                })}
              </ul>,
            );
            continue;
          }

          if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
            const headers = splitTableRow(trimmed);
            const aligns = parseTableAlignments(lines[i + 1]);
            i += 2;
            const rows: string[][] = [];
            while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
              rows.push(splitTableRow(lines[i]));
              i++;
            }
            const tblKey = `tbl-${sIdx}-${bIdx++}`;
            blocks.push(
              <MarkdownTableBlock
                key={tblKey}
                tblKey={tblKey}
                headers={headers}
                aligns={aligns}
                rows={rows}
                isDoc={isDoc}
                inlineCtx={inlineCtx}
              />,
            );
            continue;
          }

          if (trimmed.startsWith('⚠')) {
            blocks.push(
              <div key={`w-${sIdx}-${bIdx++}`} className="rounded-xl bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                {trimmed}
              </div>,
            );
            i++;
            continue;
          }

          const pLines: string[] = [];
          while (
            i < lines.length &&
            lines[i].trim() !== '' &&
            !BLOCK_START_RE.test(lines[i].trim()) &&
            !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
          ) {
            pLines.push(lines[i]);
            i++;
          }
          const pKey = `p-${sIdx}-${bIdx++}`;
          blocks.push(
            <p key={pKey} className="whitespace-pre-wrap">
              {renderInline(pLines.join('\n'), pKey, inlineCtx)}
            </p>,
          );
        }

        return (
          <div key={`seg-${sIdx}`} className={isDoc ? 'space-y-3' : 'space-y-2'}>
            {blocks}
          </div>
        );
      })}
    </div>
  );
}
