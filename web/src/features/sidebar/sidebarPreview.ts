import type { Agent, Thread } from '@/types/musedesk';

function normalizePreviewText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function resolveSenderPrefix(
  thread: Thread,
  agentById: (id: string) => Agent | undefined,
  pick: (zh: string, en: string) => string,
  isSimple: boolean,
): string {
  const rawFrom = (thread.lastMessageFrom || '').trim();
  if (!rawFrom || rawFrom === 'system' || rawFrom === 'relay') return '';
  if (rawFrom === 'user') return pick('我', 'You');
  const scopedFrom =
    rawFrom.includes(':') || !thread.hostId ? rawFrom : `${thread.hostId}:${rawFrom}`;
  return (
    agentById(scopedFrom)?.name ||
    agentById(rawFrom)?.name ||
    (isSimple ? pick('成员', 'Member') : 'Agent')
  );
}

export function resolveGroupLastText(
  thread: Thread,
  lastText: (t?: Thread) => string,
  agentById: (id: string) => Agent | undefined,
  pick: (zh: string, en: string) => string,
  isSimple = false,
): string {
  if (thread.messages.length === 0 && thread.lastMessagePreview?.trim()) {
    const preview = normalizePreviewText(thread.lastMessagePreview);
    const who = resolveSenderPrefix(thread, agentById, pick, isSimple);
    return who ? `${who}：${preview}` : preview;
  }
  return lastText(thread);
}

export function resolveDmPreviewText(
  thread: Thread | undefined,
  dmPreviewText: (t?: Thread) => string,
  pick: (zh: string, en: string) => string,
): string {
  if (!thread) return '';
  const fromMessages = dmPreviewText(thread);
  if (fromMessages) return fromMessages;
  if (thread.messages.length === 0 && thread.lastMessagePreview?.trim()) {
    const preview = normalizePreviewText(thread.lastMessagePreview);
    return thread.lastMessageFrom === 'user' ? `${pick('我', 'You')}：${preview}` : preview;
  }
  return '';
}
