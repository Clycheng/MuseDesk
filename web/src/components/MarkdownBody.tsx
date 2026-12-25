import { useState, type ReactNode } from 'react';
import { Check, Copy, FileCode2, Image as ImageIcon } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { MermaidBlock } from '@/components/MermaidBlock';

const IMAGE_PATH_RE = /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)(?:$|[?#])/i;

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
  if (!agentNames.length || !text.includes('@')) return text;
  const escaped = agentNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = text.split(new RegExp(`(@(?:${escaped.join('|')}))`, 'g'));
  return parts.map((part, idx) =>
    part.startsWith('@') && agentNames.includes(part.slice(1)) ? (
      <span
        key={`${keyPrefix}-m-${idx}`}
        className="rounded-md bg-[var(--accent-soft)] px-1 py-0.5 font-semibold text-[var(--accent)]"
      >
        {part}
      </span>
    ) : (
      <span key={`${keyPrefix}-t-${idx}`}>{part}</span>
    ),
  );
}

/**
 * Pure-React XSS-safe inline Markdown parser:
 * supports `inline code`, **bold**, [label](url) (with file:// rendered as crisp file pills), and @mentions.
 */
function renderInline(
  text: string,
  agentNames: string[],
  keyPrefix: string,
  onOpenLocalImage?: (localPath: string) => void,
  onOpenLocalFile?: (localPath: string) => void,
): ReactNode[] {
  const tokenRe = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]]+\]\([^)]+\))/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(renderMentions(text.slice(last, match.index), agentNames, `${keyPrefix}-${idx++}`));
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
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-[var(--ink)]">
          {renderInline(tok.slice(2, -2), agentNames, `${keyPrefix}-bi-${idx}`, onOpenLocalImage, onOpenLocalFile)}
        </strong>,
      );
    } else if (tok.startsWith('[')) {
      const sep = tok.indexOf('](');
      const label = tok.slice(1, sep);
      const url = tok.slice(sep + 2, -1);
      if (url.startsWith('http://') || url.startsWith('https://')) {
        nodes.push(
          <a
            key={`${keyPrefix}-a-${idx++}`}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-2 hover:decoration-[var(--accent)]"
          >
            {label}
          </a>,
        );
      } else if (url.startsWith('file://')) {
        const cleanPath = url.replace(/^file:\/\//, '');
        const isImg = IMAGE_PATH_RE.test(cleanPath);
        if (isImg && onOpenLocalImage) {
          nodes.push(
            <button
              key={`${keyPrefix}-fi-${idx++}`}
              type="button"
              onClick={() => onOpenLocalImage(cleanPath)}
              title={`点击从本机实时预览：${cleanPath}`}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-500/12 px-2 py-0.5 align-baseline font-mono text-[12.5px] font-semibold text-emerald-700 ring-1 ring-emerald-500/25 transition hover:bg-emerald-500/20 active:scale-95 dark:text-emerald-300"
            >
              <ImageIcon size={12} className="shrink-0" />
              <span>{label}</span>
            </button>,
          );
        } else if (onOpenLocalFile) {
          nodes.push(
            <button
              key={`${keyPrefix}-f-${idx++}`}
              type="button"
              onClick={() => onOpenLocalFile(cleanPath)}
              title={`点击从本机实时预览或下载：${cleanPath}`}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 align-baseline font-mono text-[12.5px] font-medium text-[var(--accent)] ring-1 ring-[var(--accent)]/20 transition hover:brightness-95 active:scale-95"
            >
              <FileCode2 size={12} className="shrink-0" />
              <span>{label}</span>
            </button>,
          );
        } else {
          nodes.push(
            <span
              key={`${keyPrefix}-f-${idx++}`}
              title={cleanPath}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 align-baseline font-mono text-[12.5px] font-medium text-[var(--accent)]"
            >
              <FileCode2 size={12} className="shrink-0" />
              {label}
            </span>,
          );
        }
      } else {
        nodes.push(<span key={`${keyPrefix}-l-${idx++}`}>{label}</span>);
      }
    }
    last = match.index + tok.length;
  }

  if (last < text.length) {
    nodes.push(renderMentions(text.slice(last), agentNames, `${keyPrefix}-end`));
  }
  return nodes;
}

type MarkdownSegment =
  | { kind: 'text'; raw: string }
  | { kind: 'code'; lang: string; code: string; streaming?: boolean };

function splitCodeSegments(text: string): MarkdownSegment[] {
  const out: MarkdownSegment[] = [];
  const closedRe = /```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = closedRe.exec(text)) !== null) {
    if (match.index > last) {
      out.push({ kind: 'text', raw: text.slice(last, match.index) });
    }
    out.push({
      kind: 'code',
      lang: (match[1] || '').trim(),
      code: match[2].replace(/\r?\n$/, ''),
    });
    last = match.index + match[0].length;
  }

  if (last < text.length) {
    const tail = text.slice(last);
    const unclosed = /^([\s\S]*?)```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*)$/.exec(tail);
    if (unclosed) {
      if (unclosed[1]) {
        out.push({ kind: 'text', raw: unclosed[1] });
      }
      out.push({
        kind: 'code',
        lang: (unclosed[2] || '').trim(),
        code: unclosed[3],
        streaming: true,
      });
    } else {
      out.push({ kind: 'text', raw: tail });
    }
  }

  return out;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function parseTableAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((c) => {
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

export function MarkdownBody({
  text,
  agentNames = [],
  onOpenLocalImage,
  onOpenLocalFile,
}: {
  text: string;
  agentNames?: string[];
  onOpenLocalImage?: (localPath: string) => void;
  onOpenLocalFile?: (localPath: string) => void;
}) {
  // Split fenced code blocks first so internal markdown chars are never parsed
  const segments = splitCodeSegments(text);

  return (
    <div className="space-y-2 text-[14.5px] leading-[1.68] break-words">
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
          const raw = lines[i];
          const trimmed = raw.trim();

          if (!trimmed) {
            i++;
            continue;
          }

          // Horizontal rule
          if (/^([-*_]){3,}$/.test(trimmed)) {
            blocks.push(<hr key={`hr-${sIdx}-${bIdx++}`} className="my-2.5 border-0 border-t border-[var(--sep)]" />);
            i++;
            continue;
          }

          // Headings (# / ## / ### / ####)
          const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
          if (hMatch) {
            const level = hMatch[1].length;
            const cls =
              level <= 2
                ? 'pt-1.5 text-[16px] font-bold tracking-tight text-[var(--ink)]'
                : 'pt-1 text-[15px] font-bold tracking-tight text-[var(--ink)]';
            blocks.push(
              <div key={`h-${sIdx}-${bIdx++}`} className={cls}>
                {renderInline(hMatch[2], agentNames, `h-${sIdx}-${bIdx}`, onOpenLocalImage, onOpenLocalFile)}
              </div>,
            );
            i++;
            continue;
          }

          // Blockquote
          if (trimmed.startsWith('> ')) {
            const qLines: string[] = [];
            while (i < lines.length && lines[i].trim().startsWith('> ')) {
              qLines.push(lines[i].trim().slice(2));
              i++;
            }
            blocks.push(
              <blockquote
                key={`q-${sIdx}-${bIdx++}`}
                className="border-l-2 border-[var(--accent)]/50 pl-3 text-[13.5px] text-[var(--ink-2)]"
              >
                {renderInline(qLines.join(' '), agentNames, `q-${sIdx}-${bIdx}`, onOpenLocalImage, onOpenLocalFile)}
              </blockquote>,
            );
            continue;
          }

          // Ordered list (preserve original start index across interleaved bullets)
          const olStartMatch = /^(\d+)\.\s+/.exec(trimmed);
          if (olStartMatch) {
            const startNum = Number(olStartMatch[1]) || 1;
            const items: string[] = [];
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
              i++;
            }
            blocks.push(
              <ol key={`ol-${sIdx}-${bIdx++}`} start={startNum} className="list-decimal space-y-1.5 pl-5">
                {items.map((item, idx) => (
                  <li key={idx} className="pl-0.5">
                    {renderInline(item, agentNames, `ol-${sIdx}-${bIdx}-${idx}`, onOpenLocalImage, onOpenLocalFile)}
                  </li>
                ))}
              </ol>,
            );
            continue;
          }

          // Unordered list
          if (/^[-*•]\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
              i++;
            }
            blocks.push(
              <ul key={`ul-${sIdx}-${bIdx++}`} className="list-disc space-y-1.5 pl-5">
                {items.map((item, idx) => (
                  <li key={idx} className="pl-0.5">
                    {renderInline(item, agentNames, `ul-${sIdx}-${bIdx}-${idx}`, onOpenLocalImage, onOpenLocalFile)}
                  </li>
                ))}
              </ul>,
            );
            continue;
          }

          // GFM Table (header row + separator row + body rows)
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
            blocks.push(
              <div
                key={`tbl-${sIdx}-${bIdx++}`}
                className="my-2 overflow-x-auto rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]"
              >
                <table className="w-full border-collapse text-[13px] leading-relaxed">
                  <thead>
                    <tr className="border-b border-[var(--sep)] bg-[var(--fill-2)]">
                      {headers.map((h, colIdx) => (
                        <th
                          key={colIdx}
                          className={`px-3 py-2 font-semibold text-[var(--ink)] ${alignClass(colIdx)}`}
                        >
                          {renderInline(h, agentNames, `th-${sIdx}-${bIdx}-${colIdx}`, onOpenLocalImage, onOpenLocalFile)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sep)]">
                    {rows.map((row, rIdx) => (
                      <tr key={rIdx} className="transition-colors hover:bg-[var(--fill-2)]/60">
                        {headers.map((_, colIdx) => (
                          <td
                            key={colIdx}
                            className={`px-3 py-2 align-top text-[var(--ink)] ${alignClass(colIdx)}`}
                          >
                            {renderInline(
                              row[colIdx] ?? '',
                              agentNames,
                              `td-${sIdx}-${bIdx}-${rIdx}-${colIdx}`,
                              onOpenLocalImage,
                              onOpenLocalFile,
                            )}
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

          // Warning line (e.g. transient CLI warning)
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

          // Regular paragraph (merge consecutive plain lines)
          const pLines: string[] = [];
          while (
            i < lines.length &&
            lines[i].trim() !== '' &&
            !/^(#{1,4}\s+|[-*_]{3,}$|>\s+|\d+\.\s+|[-*•]\s+|⚠)/.test(lines[i].trim()) &&
            !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
          ) {
            pLines.push(lines[i]);
            i++;
          }
          blocks.push(
            <p key={`p-${sIdx}-${bIdx++}`} className="whitespace-pre-wrap">
              {renderInline(pLines.join('\n'), agentNames, `p-${sIdx}-${bIdx}`, onOpenLocalImage, onOpenLocalFile)}
            </p>,
          );
        }

        return <div key={`seg-${sIdx}`} className="space-y-2">{blocks}</div>;
      })}
    </div>
  );
}
