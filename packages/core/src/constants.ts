import type {
  ArchiveStats,
  BackendEngineID,
  EngineInfo,
  EngineKey,
  RawQuotaPayload,
  UIEngineState,
  UIEngineUsage,
} from './types';

export const ENGINES: EngineKey[] = ['Claude', 'Codex', 'Antigravity'];

export const ENGINE_FULL: Record<EngineKey, string> = {
  Claude: 'Claude Code',
  Codex: 'OpenAI Codex',
  Antigravity: 'Antigravity',
};

export const ENGINE_HEX: Record<EngineKey, string> = {
  Claude: '#ff9f0a',
  Codex: '#40c8e0',
  Antigravity: '#7d7aff',
};

export const ENG_TO_UI: Record<string, EngineKey> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
};

export const UI_TO_ENG: Record<EngineKey, BackendEngineID> = {
  Claude: 'claude',
  Codex: 'codex',
  Antigravity: 'antigravity',
};

export const GRADS: [string, string][] = [
  ['#64d2ff', '#0a84ff'],
  ['#63e6be', '#20a4a0'],
  ['#da8fff', '#7d5bf2'],
  ['#ffd60a', '#ff9500'],
  ['#ff8aa8', '#ff375f'],
  ['#a2e36b', '#28a745'],
];

export const ROLES = [
  { name: '前端工程师', def: '前端助手' },
  { name: '后端工程师', def: '后端助手' },
  { name: '全栈开发', def: '全栈助手' },
  { name: '代码审查', def: '审查助手' },
  { name: '测试验收', def: '测试助手' },
  { name: '自定义', def: '' },
];

export const EMPTY_ARCHIVE_STATS: ArchiveStats = {
  workspaceCount: 0,
  sessionCount: 0,
  docCount: 0,
  adoptedCount: 0,
  byEngine: {},
};

export function blankEngines(): Record<EngineKey, UIEngineState> {
  return {
    Claude: { logged: false, account: '' },
    Codex: { logged: false, account: '' },
    Antigravity: { logged: false, account: '' },
  };
}

export function blankUsage(): Record<EngineKey, UIEngineUsage> {
  return {
    Claude: { plan: '未登录', used: 0, reset: '', today: 0 },
    Codex: { plan: '未登录', used: 0, reset: '', today: 0 },
    Antigravity: { plan: '未登录', used: 0, reset: '', today: 0 },
  };
}

export function mapEngineList(list?: EngineInfo[]): Record<EngineKey, UIEngineState> {
  const out = blankEngines();
  (list ?? []).forEach((it) => {
    const ui = ENG_TO_UI[it.engine];
    if (ui) {
      out[ui] = {
        logged: Boolean(it.loggedIn),
        installed: Boolean(it.installed),
        account: it.accountLabel || (it.loggedIn ? '已登录' : ''),
      };
    }
  });
  return out;
}

export function fmtCountdown(expiresAtMs: number): string {
  const left = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

export function fmtReset(iso?: string): string {
  if (!iso) return '';
  const diff = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  if (diff < 60) return `${diff} 分钟后重置`;
  if (diff < 1440) return `${Math.floor(diff / 60)} 小时 ${diff % 60} 分后重置`;
  return `${Math.floor(diff / 1440)} 天后重置`;
}

export function remainingPct(usedPct: number): number {
  return Math.max(0, Math.min(100, 100 - Math.round(usedPct || 0)));
}

export function quotaRingColor(engine: EngineKey, logged: boolean, usedPct: number): string {
  if (!logged) return ENGINE_HEX[engine];
  const rem = remainingPct(usedPct);
  if (rem <= 10) return '#ff453a';
  if (rem <= 20) return '#ff9f0a';
  return ENGINE_HEX[engine];
}

export function parseQuotaToUsage(q: RawQuotaPayload): UIEngineUsage {
  const buckets = q.buckets ?? [];
  const primary = buckets[0];
  const usedPct = primary ? Math.max(0, Math.min(100, Math.round(primary.usedPercent || 0))) : 0;
  const remPct = Math.max(0, 100 - usedPct);
  const resetText = primary?.resetsAt ? fmtReset(primary.resetsAt) : primary?.estimated ? '按本机计数估算' : '';

  let detail = '';
  if (q.loggedIn) {
    if (buckets.length > 1) {
      const parts = buckets.slice(0, 3).map((bk) => {
        const rem = Math.max(0, Math.min(100, 100 - Math.round(bk.usedPercent || 0)));
        const lbl = bk.label || (bk.window === '5h' ? '5h' : '周额度');
        return `${lbl} 剩 ${rem}%`;
      });
      detail = parts.join(' · ') + (resetText ? ` · ${resetText}` : '');
    } else if (primary) {
      if (primary.estimated) {
        detail = `本机估算已用 ${usedPct}%`;
      } else {
        const lbl = primary.label || (primary.window === '5h' ? '5h 额度' : '周额度');
        detail = `${lbl}剩 ${remPct}%（已用 ${usedPct}%）${resetText ? ` · ${resetText}` : ''}`;
      }
    }
  }

  return {
    plan: q.loggedIn ? q.planLabel || (primary?.estimated ? '本地估算' : '已登录') : '未登录',
    used: usedPct,
    reset: resetText,
    detail,
    today: q.todayMessages || 0,
  };
}
