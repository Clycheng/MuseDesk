import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { parseSeoInlineTokens, parseSeoMarkdownBlocks, type SeoInlineToken } from './seoMarkdownParser';

function renderInlineTokens(tokens: SeoInlineToken[], keyPrefix: string): ReactNode[] {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (token.type === 'code') {
      return (
        <code key={key} className="rounded bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[0.88em] text-[var(--ink)]">
          {token.code}
        </code>
      );
    }
    if (token.type === 'strong') {
      return (
        <strong key={key} className="font-semibold text-[var(--ink)]">
          {renderInlineTokens(token.children, `${key}-b`)}
        </strong>
      );
    }
    if (token.type === 'internal-link') {
      return (
        <Link key={key} to={token.href} className="font-medium text-[var(--accent)] underline-offset-4 hover:underline">
          {token.label}
        </Link>
      );
    }
    if (token.type === 'external-link') {
      return (
        <a
          key={key}
          href={token.href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
        >
          {token.label}
        </a>
      );
    }
    return <span key={key}>{token.text}</span>;
  });
}

export function renderInline(text: string, keyPrefix: string): ReactNode[] {
  return renderInlineTokens(parseSeoInlineTokens(text), keyPrefix);
}

const HEADING_CLASSES: Record<1 | 2 | 3 | 4, string> = {
  1: 'mb-4 text-3xl font-bold tracking-tight text-[var(--ink)] sm:text-4xl',
  2: 'mt-10 mb-3 text-xl font-bold tracking-tight text-[var(--ink)] sm:text-2xl',
  3: 'mt-7 mb-2 text-lg font-semibold text-[var(--ink)]',
  4: 'mt-6 mb-1.5 text-base font-semibold text-[var(--ink)]',
};

export function SeoMarkdownBlocks({ markdown }: { markdown: string }) {
  const blocks = parseSeoMarkdownBlocks(markdown);

  return (
    <>
      {blocks.map((block) => {
        const i = block.lineIndex;
        if (block.type === 'hr') {
          return <hr key={`hr-${i}`} className="my-8 border-[var(--sep)]" />;
        }
        if (block.type === 'code') {
          return (
            <pre
              key={`code-${i}`}
              className="my-5 overflow-x-auto rounded-2xl border border-[var(--sep)] bg-[#0f172a] p-4 font-mono text-[13px] leading-relaxed text-slate-100"
            >
              <code>{block.code}</code>
            </pre>
          );
        }
        if (block.type === 'heading') {
          const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4';
          return (
            <Tag key={`h${block.level}-${i}`} className={HEADING_CLASSES[block.level]}>
              {renderInline(block.text, `h-${i}`)}
            </Tag>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={`tbl-${i}`} className="my-6 overflow-x-auto rounded-2xl border border-[var(--sep)]">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-[var(--fill-2)] text-xs font-semibold text-[var(--ink)]">
                  <tr>
                    {block.headers.map((cell, cIdx) => (
                      <th key={`th-${cIdx}`} className="border-b border-[var(--sep)] px-3.5 py-2.5">
                        {renderInline(cell, `th-${i}-${cIdx}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sep)] text-[var(--ink-2)]">
                  {block.rows.map((row, rIdx) => (
                    <tr key={`tr-${rIdx}`} className="align-top">
                      {row.map((cell, cIdx) => (
                        <td key={`td-${cIdx}`} className="px-3.5 py-2.5 leading-relaxed">
                          {renderInline(cell, `td-${i}-${rIdx}-${cIdx}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={`bq-${i}`}
              className="my-5 rounded-r-xl border-l-3 border-[var(--accent)] bg-[var(--fill-2)] px-4 py-3 text-sm leading-relaxed text-[var(--ink-2)]"
            >
              {renderInline(block.text, `bq-${i}`)}
            </blockquote>
          );
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag
              key={`list-${i}`}
              className={`my-4 space-y-2 pl-5 text-[15px] leading-relaxed text-[var(--ink-2)] ${block.ordered ? 'list-decimal' : 'list-disc'}`}
            >
              {block.items.map((item, idx) => (
                <li key={`li-${i}-${idx}`}>{renderInline(item, `li-${i}-${idx}`)}</li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={`p-${i}`} className="my-4 text-[15.5px] leading-7 text-[var(--ink-2)]">
            {renderInline(block.text, `p-${i}`)}
          </p>
        );
      })}
    </>
  );
}
