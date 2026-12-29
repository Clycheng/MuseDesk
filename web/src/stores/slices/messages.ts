import { useI18nStore } from '@/lib/i18n';
import { formatMessageWithFileRefs } from '@/lib/workspaceFiles';
import { hostWS } from '@/lib/ws';
import { generateClientMsgId, shouldEnqueueThreadMessage } from '@musedesk/core';
import type { QueuedMessageItem, StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type { ChatMessage, MessageAttachment } from '@/types/musedesk';

export type MessagesSlice = Pick<
  WorkspaceStore,
  'sendMessage' | 'removeQueuedMessage' | 'clearThreadQueue' | 'steerThreadNow' | 'answerPermission'
>;

export function createMessagesSlice(set: StoreSet, get: StoreGet): MessagesSlice {
  return {
    sendMessage: (text, options) => {
      const trimmed = text.trim();
      const attachments = options?.attachments ?? [];
      const citedSessionIds = options?.citedSessionIds ?? [];
      const referencedFiles = options?.referencedFiles ?? [];
      if (!trimmed && attachments.length === 0 && referencedFiles.length === 0) return;
      const { activeThreadId, threads } = get();
      const t = threads.find((x) => x.id === activeThreadId);
      if (!t) return;

      const displayText =
        referencedFiles.length > 0
          ? formatMessageWithFileRefs(trimmed, referencedFiles)
          : trimmed || '请查看我发送的截图/附件并处理。';
      const uiAtts: MessageAttachment[] = attachments.map((a) => ({
        id: a.id,
        name: a.name,
        mimeType: a.mimeType,
        size: a.size,
        previewUrl: a.previewUrl,
      }));
      const now = Date.now();
      const clientMsgId = generateClientMsgId(now);
      const userMsg: ChatMessage = {
        id: `u_${now}`,
        from: 'user',
        text: displayText,
        clientMsgId,
        ts: now,
        ...(uiAtts.length > 0 ? { attachments: uiAtts } : {}),
      };
      const payload: Record<string, unknown> = {
        threadId: t.rawId || t.id,
        text: displayText,
        clientMsgId,
      };
      if (attachments.length > 0) {
        payload.attachments = attachments.map((a) => ({
          name: a.name,
          mimeType: a.mimeType,
          dataBase64: a.dataBase64,
        }));
      }
      if (citedSessionIds.length > 0) {
        payload.citedSessionIds = citedSessionIds;
      }
      if (options?.voiceOrigin) {
        payload.voiceOrigin = true;
      }
      const sent = hostWS.send('thread.send', t.rawId || t.id, '', payload);
      const prevQ = get().queuedMessages[t.id] || [];
      const isBusy = shouldEnqueueThreadMessage(t, prevQ.length);

      if (sent && isBusy) {
        const optItem: QueuedMessageItem = {
          id: `opt_${now}_${Math.random().toString(36).slice(2, 6)}`,
          clientMsgId,
          text: displayText,
          attachmentCount: attachments.length || undefined,
          enqueuedAt: now,
        };
        set({
          queuedMessages: {
            ...get().queuedMessages,
            [t.id]: [...prevQ, optItem],
          },
        });
        return;
      }

      const extra: ChatMessage[] = sent
        ? []
        : [{ id: `sys_${Date.now()}`, from: 'system', text: '主机当前未在线，连接恢复后请重试。' }];

      set({
        threads: threads.map((x) =>
          x.id === t.id ? { ...x, messages: [...x.messages, userMsg, ...extra] } : x,
        ),
      });
      get().markThreadRead(t.id);
    },

    removeQueuedMessage: (threadId, messageId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return;
      hostWS.send('queue.remove', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        messageId,
      });
      const cur = get().queuedMessages[threadId] || [];
      set({
        queuedMessages: {
          ...get().queuedMessages,
          [threadId]: cur.filter((x) => x.id !== messageId),
        },
      });
    },

    clearThreadQueue: (threadId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return;
      hostWS.send('queue.clear', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
      });
      set({
        queuedMessages: {
          ...get().queuedMessages,
          [threadId]: [],
        },
      });
    },

    steerThreadNow: (threadId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return;
      hostWS.send('queue.steerNow', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
      });
      get().flash('已中断当前轮，正在合并执行排队消息…');
    },

    answerPermission: (threadId, msgIndex, allow, trustTarget = false) => {
      const t = get().threads.find((x) => x.id === threadId);
      const msg = t?.messages[msgIndex];
      if (!t || !msg?.approval) return;
      const isRelayHandoff = msg.approval.kind === 'relay_handoff';
      const isAdminPlan = msg.approval.kind === 'platform_admin_plan';
      const preview = msg.approval.relayPreview;
      const effectiveTrust = Boolean(allow && trustTarget && isRelayHandoff && !preview?.senderReadonly);
      hostWS.send('permission.answer', t.rawId || t.id, '', {
        requestId: msg.approval.reqId,
        allow,
        ...(effectiveTrust ? { trustTarget: true } : {}),
      });
      if (isAdminPlan) {
        return;
      }
      const targetAgentId = msg.from !== 'user' && msg.from !== 'system' && msg.from !== 'relay' ? msg.from : t.agentId;
      set({
        agents: get().agents.map((a) => {
          if (a.id !== targetAgentId) return a;
          const nextStatus = a.status === 'waiting' ? 'working' : a.status;
          if (effectiveTrust && preview?.targetThreadId && a.permissionMode !== 'readonly') {
            const prevTrusted = a.trustedRelayTargets ?? [];
            const nextTrusted = prevTrusted.includes(preview.targetThreadId)
              ? prevTrusted
              : [...prevTrusted, preview.targetThreadId];
            return { ...a, status: nextStatus, trustedRelayTargets: nextTrusted };
          }
          return nextStatus !== a.status ? { ...a, status: nextStatus } : a;
        }),
        threads: get().threads.map((x) =>
          x.id === threadId
            ? {
                ...x,
                messages: x.messages.map((m, i) =>
                  i === msgIndex && m.approval ? { ...m, approval: { ...m.approval, done: true } } : m,
                ),
              }
            : x,
        ),
      });
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      if (isRelayHandoff) {
        const tName = preview?.targetName || msg.approval.cmd;
        if (allow && effectiveTrust) {
          get().flash(
            isZh
              ? `已确认转交，并将「${tName}」加入常用搭档`
              : `Approved handoff and added "${tName}" to trusted partners`,
          );
        } else if (allow) {
          get().flash(isZh ? `已确认转交至「${tName}」` : `Approved handoff to "${tName}"`);
        } else {
          get().flash(isZh ? '已拒绝本次转交' : 'Declined task handoff');
        }
        return;
      }
      get().flash(allow ? `已允许执行 ${msg.approval.cmd}` : '已拒绝执行');
    },
  };
}
