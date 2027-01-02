import { UI_TO_ENG } from '@/lib/constants';
import type { EngineKey } from '@/types/musedesk';

export const PROBE_TIMEOUT_MS = 12000;
export const COPY_FEEDBACK_MS = 1600;

export interface AccountPoolItem {
  id: string;
  engine: 'claude' | 'codex' | 'antigravity';
  name: string;
  configDir?: string;
  isDefault: boolean;
  active: boolean;
  loggedIn: boolean;
  accountLabel?: string;
  planLabel?: string;
  usedPercent: number;
  hasQuota: boolean;
  resetsAt?: string;
  loginCmd: string;
  probedAt?: number;
  createdAt?: number;
}

export interface AccountPoolSnapshot {
  autoRotate: boolean;
  activeByEngine: Record<string, string>;
  accounts: AccountPoolItem[];
}

export interface AccountFeedback {
  kind: 'ok' | 'err';
  text: string;
}

export type PickText = (zh: string, en: string) => string;

export function filterAccountsByEngine(snapshot: AccountPoolSnapshot | null, engine: EngineKey): AccountPoolItem[] {
  const rawEngine = UI_TO_ENG[engine];
  return (snapshot?.accounts || []).filter((acct) => acct.engine === rawEngine);
}

export function countAccountsForEngine(snapshot: AccountPoolSnapshot | null, engine: EngineKey): number {
  return filterAccountsByEngine(snapshot, engine).length;
}

export function validateNewAccountName(
  rawName: string,
  pick: PickText,
): { ok: true; name: string } | { ok: false; feedback: AccountFeedback } {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return {
      ok: false,
      feedback: {
        kind: 'err',
        text: pick(
          '请先给新账号起个好认的别名（例如：备用号、公司号）',
          'Please enter a short nickname (e.g. Work, Backup)',
        ),
      },
    };
  }
  return { ok: true, name: trimmed };
}

export function mapAccountActionResult(
  body: Record<string, unknown> | undefined,
  pick: PickText,
): { ok: boolean; feedback: AccountFeedback } {
  if (!body?.ok) {
    return {
      ok: false,
      feedback: {
        kind: 'err',
        text: String(body?.error || pick('未能更新账号，请检查本机节点连接后重试', 'Could not update account. Check your host connection and try again.')),
      },
    };
  }
  return {
    ok: true,
    feedback: {
      kind: 'ok',
      text: body?.loginCmd
        ? pick(
            '已创建独立账号槽位！请复制下方命令在目标电脑终端完成一次官方登录。',
            'Isolated account slot created! Run the login command below on your host machine once.',
          )
        : pick('账号设置已更新，下条消息起自动生效', 'Account updated — active on your next message'),
    },
  };
}
