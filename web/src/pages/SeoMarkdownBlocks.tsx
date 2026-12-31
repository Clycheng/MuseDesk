import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

const SAFE_EXTERNAL_URL_RE = /^(?:https?:\/\/|mailto:)/i;
const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;

export function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (!part) return null;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[0.88em] text-[var(--ink)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-[var(--ink)]">
          {renderInline(part.slice(2, -2), `${key}-b`)}
        </strong>
      );
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, hrefRaw] = linkMatch;
      const href = hrefRaw.trim();
      if (href.startsWith('/') && !href.startsWith('//')) {
        return (
          <Link key={key} to={href} className="font-medium text-[var(--accent)] underline-offset-4 hover:underline">
            {label}
          </Link>
        );
      }
      if (SAFE_EXTERNAL_URL_RE.test(href)) {
        return (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
          >
            {label}
          </a>
        );
      }
      return <span key={key}>{label}</span>;
    }
    return <span key={key}>{part}</span>;
  });
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line.trim());
}

export function SeoMarkdownBlocks({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-8 border-[var(--sep)]" />);
      i += 1;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      const start = i;
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${start}`}
          className="my-5 overflow-x-auto rounded-2xl border border-[var(--sep)] bg-[#0f172a] p-4 font-mono text-[13px] leading-relaxed text-slate-100"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const heading = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const content = renderInline(heading[2].trim(), `h-${i}`);
      if (level === 1) {
        blocks.push(
          <h1 key={`h1-${i}`} className="mb-4 text-3xl font-bold tracking-tight text-[var(--ink)] sm:text-4xl">
            {content}
          </h1>,
        );
      } else if (level === 2) {
        blocks.push(
          <h2 key={`h2-${i}`} className="mt-10 mb-3 text-xl font-bold tracking-tight text-[var(--ink)] sm:text-2xl">
            {content}
          </h2>,
        );
      } else if (level === 3) {
        blocks.push(
          <h3 key={`h3-${i}`} className="mt-7 mb-2 text-lg font-semibold text-[var(--ink)]">
            {content}
          </h3>,
        );
      } else {
        blocks.push(
          <h4 key={`h4-${i}`} className="mt-6 mb-1.5 text-base font-semibold text-[var(--ink)]">
            {content}
          </h4>,
        );
      }
      i += 1;
      continue;
    }

    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const start = i;
      const headers = splitTableRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${start}`} className="my-6 overflow-x-auto rounded-2xl border border-[var(--sep)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-[var(--fill-2)] text-xs font-semibold text-[var(--ink)]">
              <tr>
                {headers.map((cell, cIdx) => (
                  <th key={`th-${cIdx}`} className="border-b border-[var(--sep)] px-3.5 py-2.5">
                    {renderInline(cell, `th-${start}-${cIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sep)] text-[var(--ink-2)]">
              {rows.map((row, rIdx) => (
                <tr key={`tr-${rIdx}`} className="align-top">
                  {row.map((cell, cIdx) => (
                    <td key={`td-${cIdx}`} className="px-3.5 py-2.5 leading-relaxed">
                      {renderInline(cell, `td-${start}-${rIdx}-${cIdx}`)}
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

    if (trimmed.startsWith('>')) {
      const start = i;
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${start}`}
          className="my-5 rounded-r-xl border-l-3 border-[var(--accent)] bg-[var(--fill-2)] px-4 py-3 text-sm leading-relaxed text-[var(--ink-2)]"
        >
          {renderInline(quoteLines.join(' '), `bq-${start}`)}
        </blockquote>,
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const start = i;
      const ordered = /^\d+\.\s+/.test(trimmed);
      const itemRe = ordered ? /^\d+\.\s+/ : /^[-*]\s+/;
      const items: string[] = [];
      while (i < lines.length && itemRe.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(itemRe, ''));
        i += 1;
      }
      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(
        <ListTag
          key={`list-${start}`}
          className={`my-4 space-y-2 pl-5 text-[15px] leading-relaxed text-[var(--ink-2)] ${ordered ? 'list-decimal' : 'list-disc'}`}
        >
          {items.map((item, idx) => (
            <li key={`li-${start}-${idx}`}>{renderInline(item, `li-${start}-${idx}`)}</li>
          ))}
        </ListTag>,
      );
      continue;
    }

    const start = i;
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(?:#{1,4}\s+|```|---+$|>|[-*]\s+|\d+\.\s+)/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${start}`} className="my-4 text-[15.5px] leading-7 text-[var(--ink-2)]">
        {renderInline(paraLines.join(' '), `p-${start}`)}
      </p>,
    );
  }

  return <>{blocks}</>;
}
