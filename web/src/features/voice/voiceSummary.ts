import { DETAILS_MARKER } from '@/features/chat/messageDetails';
import type { ChatMessage } from '@/types/musedesk';

const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const HR_LINE_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const URL_RE = /(?:https?|file):\/\/[^\s<>()]+/gi;

/**
 * Strip `<!--MUSEDESK_DETAILS-->` tail and fenced code blocks while respecting fence state.
 */
function stripDetailsAndFences(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  let fenceChar = '';
  let fenceLen = 0;
  let markerIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!fenceChar) {
      const m = line.match(FENCE_OPEN_RE);
      if (m) {
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        continue;
      }
      if (line.trim() === DETAILS_MARKER) {
        markerIdx = i;
        break;
      }
    } else {
      const trimmed = line.trim();
      if (trimmed.length >= fenceLen && trimmed === fenceChar.repeat(trimmed.length)) {
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  const headLines = markerIdx >= 0 ? lines.slice(0, markerIdx) : lines;
  const extractOutsideFences = (input: string[]): string[] => {
    const out: string[] = [];
    let fChar = '';
    let fLen = 0;
    for (const line of input) {
      if (!fChar) {
        const m = line.match(FENCE_OPEN_RE);
        if (m) {
          fChar = m[1][0];
          fLen = m[1].length;
          continue;
        }
        out.push(line);
      } else {
        const trimmed = line.trim();
        if (trimmed.length >= fLen && trimmed === fChar.repeat(trimmed.length)) {
          fChar = '';
          fLen = 0;
        }
      }
    }
    return out;
  };

  const cleanedHead = extractOutsideFences(headLines);
  if (cleanedHead.some((l) => l.trim().length > 0) || markerIdx < 0) {
    return cleanedHead;
  }
  // Fallback when message started directly with <!--MUSEDESK_DETAILS-->
  return extractOutsideFences(lines.slice(markerIdx + 1));
}

function cleanSpokenLine(rawLine: string): string {
  const trimmed = rawLine.trim();
  if (!trimmed || HR_LINE_RE.test(trimmed) || TABLE_SEP_RE.test(trimmed) || TABLE_ROW_RE.test(trimmed)) {
    return '';
  }

  let s = trimmed
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(URL_RE, ' ')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>+\s*/, '')
    .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/^\[[ xX]\]\s+/, '')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip leftover unpaired markdown emphasis characters at boundaries
  s = s.replace(/^[*_~`]+|[*_~`]+$/g, '').trim();
  return s;
}

function truncateCodePoints(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  if (maxChars === 1) return '…';
  const slice = chars.slice(0, maxChars - 1).join('').replace(/[\s,，、;；:：]+$/, '');
  return `${slice}…`;
}

/**
 * Extract a concise spoken summary from an agent Markdown reply:
 * - Strips `<!--MUSEDESK_DETAILS-->` detail tails
 * - Strips fenced code blocks, Markdown tables, URLs, and inline formatting
 * - Caps output to at most `maxLines` non-empty lines and `maxChars` code points
 */
export function extractVoiceSummary(markdown: string, maxLines = 3, maxChars = 160): string {
  if (!markdown || !markdown.trim() || maxLines <= 0 || maxChars <= 0) {
    return '';
  }

  const lines = stripDetailsAndFences(markdown);
  const picked: string[] = [];
  for (const rawLine of lines) {
    const clean = cleanSpokenLine(rawLine);
    if (!clean) continue;
    picked.push(clean);
    if (picked.length >= maxLines) break;
  }

  if (picked.length === 0) return '';
  const joined = picked.join('\n');
  return truncateCodePoints(joined, maxChars);
}

export interface ThreadTailSnapshot {
  threadId: string | null;
  tailId: string | null;
  tailStreaming: boolean;
  count: number;
  enteredAtMs?: number;
}

export function isAgentReplyMessage(msg: ChatMessage | undefined): msg is ChatMessage {
  if (!msg) return false;
  if (msg.from === 'user' || msg.from === 'system' || msg.from === 'relay') return false;
  if (msg.approval && !msg.text.trim()) return false;
  return Boolean(msg.text.trim());
}

/**
 * Pure detector that returns the newly completed agent message for the active thread,
 * returning null on initial mount, thread switch (historical replay), initial paged_history_v1
 * hydration, pagination prepends, or duplicate message IDs.
 */
export function detectNewlyCompletedAgentMessage(
  prev: ThreadTailSnapshot,
  threadId: string,
  messages: ChatMessage[],
  lastSpokenMsgId: string | null,
  nowMs: number = Date.now(),
): { message: ChatMessage | null; nextSnapshot: ThreadTailSnapshot } {
  const tail = messages.length > 0 ? messages[messages.length - 1] : undefined;
  const enteredAtMs = prev.threadId !== threadId ? nowMs : (prev.enteredAtMs ?? nowMs);
  const nextSnapshot: ThreadTailSnapshot = {
    threadId,
    tailId: tail?.id ?? null,
    tailStreaming: Boolean(tail?.streaming),
    count: messages.length,
    enteredAtMs,
  };

  if (prev.threadId !== threadId || !tail || !isAgentReplyMessage(tail) || tail.streaming) {
    return { message: null, nextSnapshot };
  }

  if (lastSpokenMsgId && tail.id === lastSpokenMsgId) {
    return { message: null, nextSnapshot };
  }

  const finishedStreaming = prev.tailId === tail.id && prev.tailStreaming && !tail.streaming;
  if (finishedStreaming) {
    return { message: tail, nextSnapshot };
  }

  const newTailAppended = tail.id !== prev.tailId && messages.length > prev.count;
  if (!newTailAppended) {
    return { message: null, nextSnapshot };
  }

  // Guard against paged_history_v1 initial page hydration (0 -> N historical messages after thread switch).
  const isInitialHistoryHydration =
    prev.count === 0 &&
    (messages.length > 1 || (typeof tail.ts === 'number' && tail.ts > 0 && tail.ts < enteredAtMs - 1000));
  if (isInitialHistoryHydration) {
    return { message: null, nextSnapshot };
  }

  return { message: tail, nextSnapshot };
}
