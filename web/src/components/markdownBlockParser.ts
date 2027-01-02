import {
  isTableSeparator,
  parseTableAlignments,
  splitTableRow,
} from '@/components/markdownHelpers';

export const TASK_ITEM_RE = /^\[([ xX])\]\s+(.*)$/;
export const BLOCK_START_RE = /^(#{1,4}\s+|[-*_]{3,}$|>\s?|>\s*|\d+\.\s+|[-*•]\s+|⚠)/;

export interface MarkdownTaskListItem {
  isTask: boolean;
  checked: boolean;
  text: string;
}

export type MarkdownTextBlock =
  | { type: 'hr' }
  | { type: 'heading'; level: number; text: string }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'ol'; startNum: number; items: string[] }
  | { type: 'ul'; allTasks: boolean; items: MarkdownTaskListItem[] }
  | { type: 'table'; headers: string[]; aligns: ReturnType<typeof parseTableAlignments>; rows: string[][] }
  | { type: 'warning'; text: string }
  | { type: 'paragraph'; text: string };

export function parseMarkdownTextBlocks(raw: string): MarkdownTextBlock[] {
  const lines = raw.split('\n');
  const blocks: MarkdownTextBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) { i++; continue; }

    if (/^([-*_]){3,}$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      blocks.push({ type: 'heading', level: hMatch[1].length, text: hMatch[2] });
      i++;
      continue;
    }

    if (trimmed === '>' || trimmed.startsWith('> ')) {
      const qLines: string[] = [];
      while (i < lines.length && (lines[i].trim() === '>' || lines[i].trim().startsWith('> '))) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', lines: qLines });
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
      blocks.push({ type: 'ol', startNum, items });
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const rawItems: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        rawItems.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      const items: MarkdownTaskListItem[] = rawItems.map((item) => {
        const taskMatch = TASK_ITEM_RE.exec(item);
        if (taskMatch) {
          return { isTask: true, checked: taskMatch[1].toLowerCase() === 'x', text: taskMatch[2] };
        }
        return { isTask: false, checked: false, text: item };
      });
      blocks.push({ type: 'ul', allTasks: items.every((item) => item.isTask), items });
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
      blocks.push({ type: 'table', headers, aligns, rows });
      continue;
    }

    if (trimmed.startsWith('⚠')) {
      blocks.push({ type: 'warning', text: trimmed });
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
    blocks.push({ type: 'paragraph', text: pLines.join('\n') });
  }

  return blocks;
}
