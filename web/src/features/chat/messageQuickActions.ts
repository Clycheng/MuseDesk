const DETAILS_MARKER_LINE_RE = /^[ \t]*<!--\s*MUSEDESK_DETAILS\s*-->[ \t]*$/gim;
const DETAILS_MARKER_INLINE_RE = /<!--\s*MUSEDESK_DETAILS\s*-->/gi;

export interface BuildQuotedReplyArgs {
  rawText: string;
  senderLabel: string;
  mentionAgentName?: string;
  isZh: boolean;
  maxSnippetChars?: number;
}

export function stripMessageCopyText(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/\r\n?/g, '\n')
    .replace(DETAILS_MARKER_LINE_RE, '')
    .replace(DETAILS_MARKER_INLINE_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildQuotedReplyText({
  rawText,
  senderLabel,
  mentionAgentName,
  isZh,
  maxSnippetChars = 120,
}: BuildQuotedReplyArgs): string {
  const normalized = stripMessageCopyText(rawText)
    .replace(/\s+/g, ' ')
    .replace(/^[#>\s]+/, '')
    .trim();
  if (!normalized) return '';

  const limit = Math.max(1, Math.floor(maxSnippetChars));
  const chars = Array.from(normalized);
  const excerpt = chars.length > limit ? `${chars.slice(0, limit).join('')}…` : normalized;
  const safeSender = senderLabel.replace(/[\r\n*]+/g, ' ').replace(/\s+/g, ' ').trim() || (isZh ? '消息' : 'Message');
  const sep = isZh ? '：' : ': ';
  const safeMention = (mentionAgentName ?? '').replace(/[\r\n]+/g, ' ').trim();
  const mentionPrefix = safeMention ? `@${safeMention} ` : '';
  return `> **${safeSender}**${sep}${excerpt}\n\n${mentionPrefix}`;
}

export function mergeQuoteIntoDraft(currentDraft: string, quoteBlock: string): string {
  if (!quoteBlock.trim()) return currentDraft;
  if (!currentDraft.trim()) return quoteBlock;

  const firstQuoteLine = quoteBlock.split('\n')[0]?.trim() ?? '';
  const trimmedDraft = currentDraft.trimStart();
  if (firstQuoteLine && trimmedDraft.startsWith(firstQuoteLine)) return currentDraft;

  if (quoteBlock.endsWith('\n\n') || /\n\n@[^\n]+ $/.test(quoteBlock)) {
    return `${quoteBlock}${trimmedDraft}`;
  }
  return `${quoteBlock.trimEnd()}\n\n${trimmedDraft}`;
}
