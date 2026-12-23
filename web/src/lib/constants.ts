import type { BackendEngineID, EngineInfo, EngineKey, UIEngineState, UIEngineUsage } from '@/types/musedesk';

export const ENGINES: EngineKey[] = ['Claude', 'Codex', '反重力'];

export const ENGINE_FULL: Record<EngineKey, string> = {
  Claude: 'Claude Code',
  Codex: 'OpenAI Codex',
  反重力: '反重力 Antigravity',
};

export const ENGINE_HEX: Record<EngineKey, string> = {
  Claude: '#ff9f0a',
  Codex: '#40c8e0',
  反重力: '#7d7aff',
};

export const ENG_TO_UI: Record<string, EngineKey> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: '反重力',
};

export const UI_TO_ENG: Record<EngineKey, BackendEngineID> = {
  Claude: 'claude',
  Codex: 'codex',
  反重力: 'antigravity',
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

export function blankEngines(): Record<EngineKey, UIEngineState> {
  return {
    Claude: { logged: false, account: '' },
    Codex: { logged: false, account: '' },
    反重力: { logged: false, account: '' },
  };
}

export function blankUsage(): Record<EngineKey, UIEngineUsage> {
  return {
    Claude: { plan: '未登录', used: 0, reset: '', today: 0 },
    Codex: { plan: '未登录', used: 0, reset: '', today: 0 },
    反重力: { plan: '未登录', used: 0, reset: '', today: 0 },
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

export const APPLE_SPRING = { type: 'spring' as const, stiffness: 360, damping: 32, mass: 0.9 };
