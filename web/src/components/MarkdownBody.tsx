import { useState, type ReactNode } from 'react';
import { Check, Copy, FileCode2, FileText, Image as ImageIcon } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { MermaidBlock } from '@/components/MermaidBlock';
import {
  createHeadingSlugger,
  isTableSeparator,
  parseTableAlignments,
  resolveSafeWorkspaceDocLink,
  splitCodeSegments,
  splitTableRow,
  tokenizeMentions,
} from '@/components/markdownHelpers';

const IMAGE_PATH_RE = /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)(?:$|[?#])/i;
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

interface InlineContext {
  agentNames: string[];
  currentFilePath?: string;
  workspaceRoot?: string;
  onOpenLocalImage?: (localPath: string) => void;
  onOpenLocalFile?: (localPath: string) => void;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const { pick } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="my-2 overflow-hidden rounded-2xl bg-[#12141c] text-zinc-100 ring-1 ring-white/8">
      <div className="flex items-center justify-between border-b border-white/8 px-3.5 py-1.5 text-[11px] text-zinc-400">
        <span className="font-mono uppercase">{lang || 'code'}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(code).catch(() => {});
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
          className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/20"
        >
          {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
          {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
        </button>
      </div>
      <pre className="overflow-x-auto px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderMentions(text: string, agentNames: string[], keyPrefix: string): ReactNode {
  if (!text.includes('@')) return text;
  const tokens = tokenizeMentions(text, agentNames);
  if (tokens.length === 1 && tokens[0].kind === 'text') return text;

  return tokens.map((tok, idx) => {
    if (tok.kind === 'broadcast') {
      return (
        <span
          key={`${keyPrefix}-b-${idx}`}
          className="rounded-md bg-amber-500/15 px-1 py-0.5 font-semibold text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-300"
        >
          {tok.value}
        </span>
      );
    }
    if (tok.kind === 'mention') {
      return (
        <span
          key={`${keyPrefix}-m-${idx}`}
          className="rounded-md bg-[var(--accent-soft)] px-1 py-0.5 font-semibold text-[var(--accent)]"
        >
          {tok.value}
        </span>
      );
    }
    return <span key={`${keyPrefix}-t-${idx}`}>{tok.value}</span>;
  });
}

function renderMarkdownLink(label: string, url: string, key: string, ctx: InlineContext): ReactNode {
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return (
      <a
        key={key}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-2 hover:decoration-[var(--accent)]"
      >
        {label}
      </a>
    );
  }

  if (url.startsWith('file://')) {
    const cleanPath = url.replace(/^file:\/\//, '');
    const isImg = IMAGE_PATH_RE.test(cleanPath);
    if (isImg && ctx.onOpenLocalImage) {
      return (
        <button
          key={key}
          type="button"
          onClick={() => ctx.onOpenLocalImage?.(cleanPath)}
          title={`点击从本机实时预览：${cleanPath}`}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-500/12 px-2 py-0.5 align-baseline font-mono text-[12.5px] font-semibold text-emerald-700 ring-1 ring-emerald-500/25 transition hover:bg-emerald-500/20 active:scale-95 dark:text-emerald-300"
        >
          <ImageIcon size={12} className="shrink-0" />
          <span>{label}</span>
        </button>
      );
    }
    if (ctx.onOpenLocalFile) {
      return (
        <button
          key={key}
          type="button"
          onClick={() => ctx.onOpenLocalFile?.(cleanPath)}
          title={`点击从本机实时预览或下载：${cleanPath}`}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 align-baseline font-mono text-[12.5px] font-medium text-[var(--accent)] ring-1 ring-[var(--accent)]/20 transition hover:brightness-95 active:scale-95"
        >
          <FileCode2 size={12} className="shrink-0" />
          <span>{label}</span>
        </button>
      );
    }
    return (
      <span
        key={key}
        title={cleanPath}
        className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 align-baseline font-mono text-[12.5px] font-medium text-[var(--accent)]"
      >
        <FileCode2 size={12} className="shrink-0" />
        {label}
      </span>
    );
  }

  if (ctx.onOpenLocalFile && ctx.workspaceRoot) {
    const safeDocPath = resolveSafeWorkspaceDocLink(url, ctx.currentFilePath, ctx.workspaceRoot);
    if (safeDocPath) {
      return (
        <button
          key={key}
          type="button"
          data-doc-link={safeDocPath}
          onClick={() => ctx.onOpenLocalFile?.(safeDocPath)}
          title={`打开工作区文档：${safeDocPath}`}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--accent-soft)]/80 px-1.5 py-0.5 align-baseline font-medium text-[var(--accent)] ring-1 ring-[var(--accent)]/20 transition hover:bg-[var(--accent-soft)] active:scale-95"
        >
          <FileText size={12} className="shrink-0" />
          <span className="underline decoration-[var(--accent)]/40 underline-offset-2">{label}</span>
        </button>
      );
    }
  }

  return <span key={key}>{label}</span>;
}

/**
 * Pure-React XSS-safe inline Markdown parser:
 * supports `inline code`, `<br/>`, `**bold**`, `~~strikethrough~~`, `*italic*`,
 * `[label](url)` (with safe workspace doc links + `file://` pills), and `@mentions`.
 */
function renderInline(text: string, keyPrefix: string, ctx: InlineContext): ReactNode[] {
  const tokenRe =
    /(`[^`\n]+`|<[bB][rR]\s*\/?>|\*\*(?:(?!\*\*)[^\n])+\*\*|~~(?:(?!~~)[^\n])+~~|(?<![A-Za-z0-9_*])\*(?:[^\s*\n]|[^\s*\n][^*\n]*[^\s*\n])\*(?![A-Za-z0-9_*])|\[[^\]]+\]\([^)]+\))/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(renderMentions(text.slice(last, match.index), ctx.agentNames, `${keyPrefix}-${idx++}`));
    }
    const tok = match[0];
    if (tok.startsWith('`') && tok.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="rounded-md bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[13px] text-[var(--ink)]"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (/^<[bB][rR]\s*\/?>$/.test(tok)) {
      nodes.push(<br key={`${keyPrefix}-br-${idx++}`} />);
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-[var(--ink)]">
          {renderInline(tok.slice(2, -2), `${keyPrefix}-bi-${idx}`, ctx)}
        </strong>,
      );
    } else if (tok.startsWith('~~') && tok.endsWith('~~')) {
      nodes.push(
        <del key={`${keyPrefix}-s-${idx++}`} className="text-[var(--ink-2)] line-through">
          {renderInline(tok.slice(2, -2), `${keyPrefix}-si-${idx}`, ctx)}
        </del>,
      );
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      nodes.push(
        <em key={`${keyPrefix}-i-${idx++}`} className="italic">
          {renderInline(tok.slice(1, -1), `${keyPrefix}-ii-${idx}`, ctx)}
        </em>,
      );
    } else if (tok.startsWith('[')) {
      const sep = tok.indexOf('](');
      const label = tok.slice(1, sep);
      const url = tok.slice(sep + 2, -1).trim();
      nodes.push(renderMarkdownLink(label, url, `${keyPrefix}-l-${idx++}`, ctx));
    }
    last = match.index + tok.length;
  }

  if (last < text.length) {
    nodes.push(renderMentions(text.slice(last), ctx.agentNames, `${keyPrefix}-end`));
  }
  return nodes;
}

function renderHeadingBlock(
  level: number,
  rawText: string,
  slug: string | undefined,
  key: string,
  isDoc: boolean,
  ctx: InlineContext,
): ReactNode {
  const children = renderInline(rawText, key, ctx);
  if (isDoc) {
    if (level === 1) {
      return (
        <h1
          key={key}
          id={slug}
          className="mt-5 scroll-mt-4 border-b border-[var(--sep)] pb-2 text-[22px] font-bold tracking-tight text-[var(--ink)] first:mt-0"
        >
          {children}
        </h1>
      );
    }
    if (level === 2) {
      return (
        <h2
          key={key}
          id={slug}
          className="mt-5 scroll-mt-4 text-[18px] font-semibold tracking-tight text-[var(--ink)] first:mt-0"
        >
          {children}
        </h2>
      );
    }
    if (level === 3) {
      return (
        <h3
          key={key}
          id={slug}
          className="mt-4 scroll-mt-4 text-[15.5px] font-semibold tracking-tight text-[var(--ink)] first:mt-0"
        >
          {children}
        </h3>
      );
    }
    return (
      <h4 key={key} className="mt-3 text-[14.5px] font-semibold tracking-tight text-[var(--ink)]">
        {children}
      </h4>
    );
  }

  const cls =
    level <= 2
      ? 'pt-1.5 text-[16px] font-bold tracking-tight text-[var(--ink)]'
      : 'pt-1 text-[15px] font-bold tracking-tight text-[var(--ink)]';
  return (
    <div key={key} id={slug} className={cls}>
      {children}
    </div>
  );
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
            blocks.push(
              renderHeadingBlock(level, hMatch[2], slug, `h-${sIdx}-${bIdx++}`, isDoc, inlineCtx),
            );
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
              <ul
                key={ulKey}
                className={allTasks ? 'list-none space-y-1.5 pl-1' : 'list-disc space-y-1.5 pl-5'}
              >
                {items.map((item, idx) => {
                  const taskMatch = TASK_ITEM_RE.exec(item);
                  if (taskMatch) {
                    const checked = taskMatch[1].toLowerCase() === 'x';
                    return (
                      <li
                        key={idx}
                        data-task-item="true"
                        className={`flex list-none items-start gap-2 ${allTasks ? '' : '-ml-4'}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          readOnly
                          disabled
                          className="mt-1 h-3.5 w-3.5 shrink-0 rounded accent-[var(--accent)]"
                        />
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
            const alignClass = (colIdx: number) =>
              aligns[colIdx] === 'right'
                ? 'text-right'
                : aligns[colIdx] === 'center'
                  ? 'text-center'
                  : 'text-left';
            const tblKey = `tbl-${sIdx}-${bIdx++}`;
            blocks.push(
              <div
                key={tblKey}
                className={
                  isDoc
                    ? 'my-3 max-h-[70vh] overflow-auto rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xs'
                    : 'my-2 overflow-x-auto rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]'
                }
              >
                <table className="w-full border-collapse text-[13px] leading-relaxed">
                  <thead className={isDoc ? 'sticky top-0 z-10 bg-[var(--fill-2)]' : ''}>
                    <tr className="border-b border-[var(--sep)] bg-[var(--fill-2)]">
                      {headers.map((h, colIdx) => (
                        <th
                          key={colIdx}
                          className={`${isDoc ? 'px-3.5 py-2.5' : 'px-3 py-2'} font-semibold text-[var(--ink)] ${alignClass(colIdx)}`}
                        >
                          {renderInline(h, `${tblKey}-th-${colIdx}`, inlineCtx)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sep)]">
                    {rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className={
                          isDoc
                            ? 'transition-colors even:bg-[var(--fill-2)]/35 hover:bg-[var(--fill-2)]/70'
                            : 'transition-colors hover:bg-[var(--fill-2)]/60'
                        }
                      >
                        {headers.map((_, colIdx) => (
                          <td
                            key={colIdx}
                            className={`${isDoc ? 'px-3.5 py-2.5' : 'px-3 py-2'} align-top text-[var(--ink)] ${alignClass(colIdx)}`}
                          >
                            {renderInline(row[colIdx] ?? '', `${tblKey}-td-${rIdx}-${colIdx}`, inlineCtx)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>,
            );
            continue;
          }

          if (trimmed.startsWith('⚠')) {
            blocks.push(
              <div
                key={`w-${sIdx}-${bIdx++}`}
                className="rounded-xl bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300"
              >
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
