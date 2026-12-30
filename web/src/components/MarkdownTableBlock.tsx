import type { parseTableAlignments } from '@/components/markdownHelpers';
import { type InlineContext, renderInline } from './markdownInlineRenderer';

export interface MarkdownTableBlockProps {
  tblKey: string;
  headers: string[];
  aligns: ReturnType<typeof parseTableAlignments>;
  rows: string[][];
  isDoc: boolean;
  inlineCtx: InlineContext;
}

export function MarkdownTableBlock({
  tblKey,
  headers,
  aligns,
  rows,
  isDoc,
  inlineCtx,
}: MarkdownTableBlockProps) {
  const alignClass = (colIdx: number) =>
    aligns[colIdx] === 'right'
      ? 'text-right'
      : aligns[colIdx] === 'center'
        ? 'text-center'
        : 'text-left';

  return (
    <div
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
    </div>
  );
}
