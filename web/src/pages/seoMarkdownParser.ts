export const SAFE_EXTERNAL_URL_RE = /^(?:https?:\/\/|mailto:)/i;
const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;

export type SeoInlineToken =
  | { type: 'text'; text: string }
  | { type: 'code'; code: string }
  | { type: 'strong'; children: SeoInlineToken[] }
  | { type: 'internal-link'; label: string; href: string }
  | { type: 'external-link'; label: string; href: string };

export type SeoMarkdownBlock =
  | { type: 'hr'; lineIndex: number }
  | { type: 'code'; lineIndex: number; code: string }
  | { type: 'heading'; lineIndex: number; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'table'; lineIndex: number; headers: string[]; rows: string[][] }
  | { type: 'blockquote'; lineIndex: number; text: string }
  | { type: 'list'; lineIndex: number; ordered: boolean; items: string[] }
  | { type: 'paragraph'; lineIndex: number; text: string };

export function parseSeoInlineTokens(text: string): SeoInlineToken[] {
  const tokens: SeoInlineToken[] = [];
  for (const part of text.split(INLINE_TOKEN_RE)) {
    if (!part) continue;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      tokens.push({ type: 'code', code: part.slice(1, -1) });
      continue;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      tokens.push({ type: 'strong', children: parseSeoInlineTokens(part.slice(2, -2)) });
      continue;
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, hrefRaw] = linkMatch;
      const href = hrefRaw.trim();
      if (href.startsWith('/') && !href.startsWith('//')) tokens.push({ type: 'internal-link', label, href });
      else if (SAFE_EXTERNAL_URL_RE.test(href)) tokens.push({ type: 'external-link', label, href });
      else tokens.push({ type: 'text', text: label });
      continue;
    }
    tokens.push({ type: 'text', text: part });
  }
  return tokens;
}

export function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

export function isTableSeparator(line: string): boolean {
  return /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line.trim());
}

export function parseSeoMarkdownBlocks(markdown: string): SeoMarkdownBlock[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: SeoMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) { i += 1; continue; }
    if (/^---+$/.test(trimmed)) { blocks.push({ type: 'hr', lineIndex: i }); i += 1; continue; }

    if (trimmed.startsWith('```')) {
      const start = i;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) { codeLines.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ type: 'code', lineIndex: start, code: codeLines.join('\n') });
      continue;
    }

    const heading = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      blocks.push({ type: 'heading', lineIndex: i, level: heading[1].length as 1 | 2 | 3 | 4, text: heading[2].trim() });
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
      blocks.push({ type: 'table', lineIndex: start, headers, rows });
      continue;
    }

    if (trimmed.startsWith('>')) {
      const start = i;
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lineIndex: start, text: quoteLines.join(' ') });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const start = i;
      const ordered = /^\d+\.\s+/.test(trimmed);
      const itemRe = ordered ? /^\d+\.\s+/ : /^[-*]\s+/;
      const items: string[] = [];
      while (i < lines.length && itemRe.test(lines[i].trim())) { items.push(lines[i].trim().replace(itemRe, '')); i += 1; }
      blocks.push({ type: 'list', lineIndex: start, ordered, items });
      continue;
    }

    const start = i;
    const paraLines: string[] = [];
    while (
      i < lines.length && lines[i].trim() !== '' &&
      !/^(?:#{1,4}\s+|```|---+$|>|[-*]\s+|\d+\.\s+)/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', lineIndex: start, text: paraLines.join(' ') });
  }
  return blocks;
}
