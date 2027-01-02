import type { Agent, EngineKey, Host, RawQuotaPayload, Thread, UIEngineUsage } from '@/types/musedesk';

export function applyQuotaToHost(
  host: Host,
  ui: EngineKey,
  q: RawQuotaPayload,
  usage: UIEngineUsage,
  isBuiltin: boolean,
): Host {
  const prevEng = host.engines[ui];
  return {
    ...host,
    engines: {
      ...host.engines,
      [ui]: {
        ...prevEng,
        logged: Boolean(q.loggedIn),
        installed: true,
        account: q.accountLabel || prevEng?.model || (q.loggedIn ? (isBuiltin ? '已登录' : '就绪') : ''),
      },
    },
    usage: {
      ...host.usage,
      [ui]: usage,
    },
  };
}

export function applyTurnCompletedToThread(
  t: Thread,
  params: {
    aid: string;
    finishedId?: string;
    isInterrupted: boolean;
    needsUserAction?: unknown;
    now: number;
  },
): Thread {
  const { aid, finishedId, isInterrupted, needsUserAction, now } = params;
  const hasPendingApproval = t.messages.some(
    (m) => m.approval && !m.approval.done && (isInterrupted || !aid || m.from === aid),
  );
  if (!finishedId && !hasPendingApproval) {
    return { ...t, typing: t.typing.filter((x) => x !== aid) };
  }
  return {
    ...t,
    typing: t.typing.filter((x) => x !== aid),
    messages: t.messages.map((m) => {
      const isFinishedStream = Boolean(finishedId && m.id === finishedId);
      const shouldCloseApproval = Boolean(
        m.approval && !m.approval.done && (isInterrupted || !aid || m.from === aid),
      );
      if (!isFinishedStream && !shouldCloseApproval) return m;
      return {
        ...m,
        ...(isFinishedStream
          ? {
              streaming: false,
              ts: m.ts || now,
              ...(isInterrupted ? { interrupted: true } : {}),
              ...(typeof needsUserAction === 'boolean' ? { needsUserAction } : {}),
              workLog: m.workLog?.map((e) =>
                e.status === 'running' ? { ...e, status: (isInterrupted ? 'failed' : 'done') as 'failed' | 'done' } : e,
              ),
            }
          : {}),
        ...(shouldCloseApproval && m.approval
          ? {
              approval: {
                ...m.approval,
                done: true,
                ...(m.approval.kind === 'platform_admin_plan'
                  ? { decision: m.approval.decision ?? (isInterrupted ? 'interrupted' : 'declined') }
                  : {}),
              },
            }
          : {}),
      };
    }),
  };
}

export function applyPersistedMessageToThread(
  t: Thread,
  params: { tid: string; aid: string; rawMsgId: number; ts?: unknown },
): Thread {
  const { tid, aid, rawMsgId, ts } = params;
  if (t.messages.some((m) => m.dbId === rawMsgId)) return t;
  const rawTid = t.rawId || (tid.includes(':') ? tid.slice(tid.indexOf(':') + 1) : tid);
  const stableId = rawTid ? `${rawTid}_db_${rawMsgId}` : undefined;
  let matchIdx = -1;
  for (let i = t.messages.length - 1; i >= 0; i -= 1) {
    const m = t.messages[i];
    if (m.from === aid && !m.streaming && !m.approval && !(typeof m.dbId === 'number' && m.dbId > 0)) {
      matchIdx = i;
      break;
    }
  }
  if (matchIdx < 0) return t;
  const nextMsgs = t.messages.slice();
  const prevMsg = nextMsgs[matchIdx];
  nextMsgs[matchIdx] = {
    ...prevMsg,
    ...(stableId ? { id: stableId } : {}),
    dbId: rawMsgId,
    ...(typeof ts === 'number' && ts > 0 && !prevMsg.ts ? { ts } : {}),
  };
  return { ...t, messages: nextMsgs };
}

export function resolveCompletionSenderName(
  thread: Thread,
  agents: Agent[],
  aid: string,
): string | undefined {
  let senderName = aid ? agents.find((a) => a.id === aid)?.name : undefined;
  if (!senderName) {
    for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
      const fm = thread.messages[i];
      if (fm.from !== 'user' && fm.from !== 'system' && fm.from !== 'relay') {
        senderName = agents.find((a) => a.id === fm.from)?.name;
        break;
      }
    }
  }
  return senderName;
}

export function resolveCloudErrorFlashMessage(errCode: string, rawMessage?: unknown): string | null {
  if (errCode !== 'cloud_quota_exhausted' && errCode !== 'cloud_seat_expired') return null;
  return String(
    rawMessage ||
      (errCode === 'cloud_seat_expired'
        ? '云端席位已到期：请在 7 天保留期内导出数据或续费继续使用'
        : '云端席位预算已达硬熔断上限：请续费或导出数据切回免费本地版'),
  );
}
