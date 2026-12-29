import { isThreadAutoWelcomeMessage } from '@musedesk/core';
import { parseLegacySteps } from '@/components/WorkLogCard';
import type { ChatMessage, PendingAttachment, Thread } from '@/types/musedesk';

export function isLegacyDefaultWelcomeText(text: string): boolean {
  const trimmed = text.trim();
  return (
    /^你好，我是.+（AI 引擎：.+）。/.test(trimmed) ||
    /^你好，我是\s*.+，当前由\s*.+\s*驱动。/.test(trimmed)
  );
}

export function isEmptyDmConversation(thread?: Thread | null): boolean {
  if (!thread || thread.type !== 'dm') return false;
  if (thread.typing.length > 0) return false;
  if (
    thread.messages.length === 0 &&
    thread.historyPaged &&
    ((thread.totalMessages ?? 0) > 0 || Boolean(thread.lastMessagePreview?.trim()))
  ) {
    return false;
  }
  const nonSystemIndices: number[] = [];
  for (let i = 0; i < thread.messages.length; i += 1) {
    if (thread.messages[i].from !== 'system') {
      nonSystemIndices.push(i);
    }
  }
  if (nonSystemIndices.length === 0) return true;
  if (
    nonSystemIndices.length === 1 &&
    isThreadAutoWelcomeMessage(thread, thread.messages[nonSystemIndices[0]], nonSystemIndices[0])
  ) {
    return true;
  }
  return false;
}

export function isHiddenCompletedApproval(m: ChatMessage): boolean {
  if (m.from === 'system' || m.from === 'user' || m.relayMeta) return false;
  if (!m.approval?.done || m.streaming) return false;
  if (m.approval.kind === 'platform_admin_plan') return false;
  if (m.text?.trim() || m.thought?.trim()) return false;
  if (m.workLog && m.workLog.length > 0) return false;
  if (parseLegacySteps(m.steps).length > 0) return false;
  if ((m.stepCount ?? 0) > 0) return false;
  if (m.attachments && m.attachments.length > 0) return false;
  if (m.citations && m.citations.length > 0) return false;
  if (m.relayReceipts && m.relayReceipts.length > 0) return false;
  if (m.adminReceipts && m.adminReceipts.length > 0) return false;
  return true;
}

export function threadLastTs(t?: Thread): number {
  if (!t) return 0;
  for (let i = t.messages.length - 1; i >= 0; i -= 1) {
    const ts = t.messages[i]?.ts;
    if (typeof ts === 'number' && ts > 0) return ts;
  }
  return typeof t.lastMessageAt === 'number' && t.lastMessageAt > 0 ? t.lastMessageAt : 0;
}

export function formatShortTime(ts: number, pick: (zh: string, en: string) => string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return pick('昨天', 'Yesterday');
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

export async function readFileAsPendingAttachment(file: File): Promise<PendingAttachment | null> {
  const isImage = file.type.startsWith('image/');
  if (isImage && file.size > 1_200_000) {
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 1920;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        const b64 = dataUrl.split(',')[1] || '';
        bitmap.close();
        return {
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: (file.name || 'screenshot.jpg').replace(/\.png$/i, '.jpg'),
          mimeType: 'image/jpeg',
          dataBase64: b64,
          previewUrl: dataUrl,
          size: Math.round((b64.length * 3) / 4),
        };
      }
      bitmap.close();
    } catch {
      // Fall through to raw FileReader below
    }
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!b64) {
        resolve(null);
        return;
      }
      resolve({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name || (isImage ? `screenshot-${Date.now()}.png` : 'file'),
        mimeType: file.type || 'application/octet-stream',
        dataBase64: b64,
        previewUrl: isImage ? dataUrl : '',
        size: file.size,
      });
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}
