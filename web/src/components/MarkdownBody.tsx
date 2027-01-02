import { MermaidBlock } from '@/components/MermaidBlock';
import { createHeadingSlugger, splitCodeSegments } from '@/components/markdownHelpers';
import { MarkdownTableBlock } from './MarkdownTableBlock';
import { parseMarkdownTextBlocks } from './markdownBlockParser';
import { CodeBlock, type InlineContext, renderHeadingBlock, renderInline } from './markdownInlineRenderer';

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
  text, agentNames = [], variant = 'chat', currentFilePath, workspaceRoot, onOpenLocalImage, onOpenLocalFile,
}: MarkdownBodyProps) {
  const isDoc = variant === 'document';
  const segments = splitCodeSegments(text);
  const nextSlug = createHeadingSlugger();
  const inlineCtx: InlineContext = { agentNames, currentFilePath, workspaceRoot, onOpenLocalImage, onOpenLocalFile };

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
          return <CodeBlock key={`cb-${sIdx}`} lang={seg.lang} code={seg.code} streaming={seg.streaming} />;
        }

        const parsedBlocks = parseMarkdownTextBlocks(seg.raw);
        return (
          <div key={`seg-${sIdx}`} className={isDoc ? 'space-y-3' : 'space-y-2'}>
            {parsedBlocks.map((block, bIdx) => {
              if (block.type === 'hr') {
                return (
                  <hr
                    key={`hr-${sIdx}-${bIdx}`}
                    className={isDoc ? 'my-4 border-0 border-t border-[var(--sep)]' : 'my-2.5 border-0 border-t border-[var(--sep)]'}
                  />
                );
              }
              if (block.type === 'heading') {
                const slug = block.level <= 3 ? nextSlug(block.text).id : undefined;
                return renderHeadingBlock(block.level, block.text, slug, `h-${sIdx}-${bIdx}`, isDoc, inlineCtx);
              }
              if (block.type === 'blockquote') {
                const qKey = `q-${sIdx}-${bIdx}`;
                return (
                  <blockquote
                    key={qKey}
                    className={
                      isDoc
                        ? 'my-3 whitespace-pre-wrap rounded-r-xl border-l-[3px] border-[var(--accent)] bg-[var(--accent-soft)]/45 px-4 py-2.5 text-[13.5px] leading-relaxed text-[var(--ink-2)]'
                        : 'border-l-2 border-[var(--accent)]/50 pl-3 text-[13.5px] text-[var(--ink-2)]'
                    }
                  >
                    {renderInline(block.lines.join(isDoc ? '\n' : ' '), qKey, inlineCtx)}
                  </blockquote>
                );
              }
              if (block.type === 'ol') {
                const olKey = `ol-${sIdx}-${bIdx}`;
                return (
                  <ol key={olKey} start={block.startNum} className="list-decimal space-y-1.5 pl-5">
                    {block.items.map((item, idx) => (
                      <li key={idx} className="pl-0.5">{renderInline(item, `${olKey}-${idx}`, inlineCtx)}</li>
                    ))}
                  </ol>
                );
              }
              if (block.type === 'ul') {
                const ulKey = `ul-${sIdx}-${bIdx}`;
                return (
                  <ul key={ulKey} className={block.allTasks ? 'list-none space-y-1.5 pl-1' : 'list-disc space-y-1.5 pl-5'}>
                    {block.items.map((item, idx) =>
                      item.isTask ? (
                        <li key={idx} data-task-item="true" className={`flex list-none items-start gap-2 ${block.allTasks ? '' : '-ml-4'}`}>
                          <input type="checkbox" checked={item.checked} readOnly disabled className="mt-1 h-3.5 w-3.5 shrink-0 rounded accent-[var(--accent)]" />
                          <span className={item.checked ? 'text-[var(--ink-2)] line-through' : ''}>{renderInline(item.text, `${ulKey}-${idx}`, inlineCtx)}</span>
                        </li>
                      ) : (
                        <li key={idx} className="pl-0.5">{renderInline(item.text, `${ulKey}-${idx}`, inlineCtx)}</li>
                      ),
                    )}
                  </ul>
                );
              }
              if (block.type === 'table') {
                const tblKey = `tbl-${sIdx}-${bIdx}`;
                return (
                  <MarkdownTableBlock
                    key={tblKey} tblKey={tblKey} headers={block.headers} aligns={block.aligns}
                    rows={block.rows} isDoc={isDoc} inlineCtx={inlineCtx}
                  />
                );
              }
              if (block.type === 'warning') {
                return (
                  <div key={`w-${sIdx}-${bIdx}`} className="rounded-xl bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                    {block.text}
                  </div>
                );
              }
              const pKey = `p-${sIdx}-${bIdx}`;
              return <p key={pKey} className="whitespace-pre-wrap">{renderInline(block.text, pKey, inlineCtx)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}
