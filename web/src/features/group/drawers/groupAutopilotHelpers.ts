import type { ThreadAutopilotConfig, ThreadAutopilotState } from '@/types/musedesk';

export const DEFAULT_AUTOPILOT_CONSTITUTION_PATH = 'EVOLUTION.md';
export const MAX_AUTOPILOT_CONSTITUTION_PATH_LEN = 160;

export const DEFAULT_AUTOPILOT_CONFIG: ThreadAutopilotConfig = {
  maxWavesPerDay: 6,
  maxTurnsPerWave: 30,
  maxConsecutiveFailures: 2,
  cooldownSec: 60,
  constitutionPath: DEFAULT_AUTOPILOT_CONSTITUTION_PATH,
};

export const AUTOPILOT_MAX_WAVES_OPTIONS = [2, 6, 10, 20] as const;
export const AUTOPILOT_MAX_TURNS_OPTIONS = [20, 30, 45] as const;

export type ConstitutionPathErrorReason =
  | 'too_long'
  | 'illegal_scheme'
  | 'absolute_path'
  | 'trailing_slash'
  | 'unsafe_segment'
  | 'sensitive_path';

export type ConstitutionPathValidation =
  | { ok: true; value: string }
  | { ok: false; reason: ConstitutionPathErrorReason };

export interface AutopilotHeaderBadge {
  kind: 'active' | 'cooldown';
  shortLabel: string;
  fullLabel: string;
  cooldownRemainingSec?: number;
}

export interface AutopilotSummaryNotice {
  dayKey?: string;
  wavesText?: string;
  nextWaveText?: string;
  reason: string;
  rawText: string;
}

const RESERVED_WIN_DEVICES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);
const SENSITIVE_DIR_SEGMENTS = ['/.ssh', '/.aws', '/.gnupg', '/.kube', '/.musedesk/data', '/.git', '/keychains'] as const;
const SENSITIVE_FILENAMES = new Set([
  'engines.json', 'node.json', 'channels.json', 'credentials.json', 'node-ipc.json', 'node-ipc.sock',
  'node.db', 'node.db-wal', 'node.db-shm', '.netrc', '.npmrc', '.pypirc',
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', 'authorized_keys', 'known_hosts', '.git',
]);
const SENSITIVE_EXTS = ['.pem', '.key', '.p12', '.pfx', '.kdbx', '.jks'] as const;

function isReservedWinDeviceSegment(seg: string): boolean {
  let s = seg.trim().replace(/[. ]+$/, '');
  const dot = s.indexOf('.');
  if (dot >= 0) s = s.slice(0, dot).trim();
  return RESERVED_WIN_DEVICES.has(s.toUpperCase());
}

function isSensitiveConstitutionPath(parts: string[]): boolean {
  const normParts = parts.map((seg) => seg.trim().replace(/[. ]+$/, '').toLowerCase());
  const base = normParts[normParts.length - 1] ?? '';
  if (
    base === '.env' || base.startsWith('.env.') || base.endsWith('.env') ||
    SENSITIVE_FILENAMES.has(base) || SENSITIVE_EXTS.some((ext) => base.endsWith(ext))
  ) {
    return true;
  }
  const norm = `/${normParts.join('/')}`;
  if (norm.endsWith('/.musedesk/engines.json')) return true;
  return SENSITIVE_DIR_SEGMENTS.some((dir) => norm.endsWith(dir) || norm.includes(`${dir}/`));
}

export function validateAutopilotConstitutionPath(raw?: string | null): ConstitutionPathValidation {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { ok: true, value: DEFAULT_AUTOPILOT_CONSTITUTION_PATH };
  if (Array.from(trimmed).length > MAX_AUTOPILOT_CONSTITUTION_PATH_LEN) return { ok: false, reason: 'too_long' };
  if (trimmed.includes('\0') || trimmed.toLowerCase().startsWith('file://')) return { ok: false, reason: 'illegal_scheme' };
  let slashed = trimmed.replaceAll('\\', '/');
  if (slashed.startsWith('/') || /^[A-Za-z]:/.test(slashed)) return { ok: false, reason: 'absolute_path' };
  while (slashed.startsWith('./')) slashed = slashed.slice(2);
  if (slashed === '' || slashed === '.') return { ok: true, value: DEFAULT_AUTOPILOT_CONSTITUTION_PATH };
  if (slashed.endsWith('/')) return { ok: false, reason: 'trailing_slash' };
  const parts = slashed.split('/');
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..' || seg.includes(':') || isReservedWinDeviceSegment(seg)) {
      return { ok: false, reason: 'unsafe_segment' };
    }
  }
  if (isSensitiveConstitutionPath(parts)) return { ok: false, reason: 'sensitive_path' };
  return { ok: true, value: parts.join('/') };
}

function clampBudget(v: unknown, defVal: number, minVal: number, maxVal: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return defVal;
  return Math.min(maxVal, Math.max(minVal, Math.floor(v)));
}

export function normalizeAutopilotConfig(raw?: Partial<ThreadAutopilotConfig> | null): ThreadAutopilotConfig {
  const pathCheck = validateAutopilotConstitutionPath(raw?.constitutionPath);
  return {
    maxWavesPerDay: clampBudget(raw?.maxWavesPerDay, DEFAULT_AUTOPILOT_CONFIG.maxWavesPerDay, 1, 20),
    maxTurnsPerWave: clampBudget(raw?.maxTurnsPerWave, DEFAULT_AUTOPILOT_CONFIG.maxTurnsPerWave, 5, 60),
    maxConsecutiveFailures: clampBudget(raw?.maxConsecutiveFailures, DEFAULT_AUTOPILOT_CONFIG.maxConsecutiveFailures, 1, 5),
    cooldownSec: clampBudget(raw?.cooldownSec, DEFAULT_AUTOPILOT_CONFIG.cooldownSec, 10, 600),
    constitutionPath: pathCheck.ok ? pathCheck.value : DEFAULT_AUTOPILOT_CONSTITUTION_PATH,
  };
}

export function resolveThreadAutopilot(state?: ThreadAutopilotState | null): ThreadAutopilotState {
  if (!state) {
    return {
      enabled: false,
      config: { ...DEFAULT_AUTOPILOT_CONFIG },
      waveIndex: 0,
      wavesToday: 0,
      waveTurns: 0,
      consecutiveFailures: 0,
      handoffStreak: 0,
    };
  }
  return { ...state, config: normalizeAutopilotConfig(state.config) };
}

export function buildOptimisticAutopilotState(
  current: ThreadAutopilotState | undefined,
  enabled: boolean,
  configPatch?: Partial<ThreadAutopilotConfig>,
): { config: ThreadAutopilotConfig; nextState: ThreadAutopilotState } {
  const prev = resolveThreadAutopilot(current);
  const config = normalizeAutopilotConfig(configPatch ? { ...prev.config, ...configPatch } : prev.config);
  const pathChanged = config.constitutionPath !== prev.config.constitutionPath;
  const nextState: ThreadAutopilotState = enabled
    ? {
        ...prev,
        enabled: true,
        config,
        waveIndex: Math.max(1, prev.waveIndex),
        consecutiveFailures: 0,
        handoffStreak: 0,
        cooldownUntilMs: undefined,
        lastStopReason: '',
        ...(pathChanged ? { constitutionFound: undefined } : {}),
      }
    : { ...prev, enabled: false, config, cooldownUntilMs: undefined, ...(pathChanged ? { constitutionFound: undefined } : {}) };
  return { config, nextState };
}

export function formatAutopilotMetrics(state: ThreadAutopilotState, isZh: boolean): string {
  const cfg = normalizeAutopilotConfig(state.config);
  const waveNo = state.waveIndex > 0 ? state.waveIndex : state.enabled ? 1 : 0;
  return isZh
    ? `今日波次 ${state.wavesToday} / ${cfg.maxWavesPerDay} · 当前第 ${waveNo} 波 · 第 ${state.waveTurns}/${cfg.maxTurnsPerWave} 轮`
    : `Today ${state.wavesToday}/${cfg.maxWavesPerDay} waves · Wave #${waveNo} · Turn ${state.waveTurns}/${cfg.maxTurnsPerWave}`;
}

export function formatAutopilotNotice(
  state: ThreadAutopilotState,
  nowMs: number,
  isZh: boolean,
): { kind: 'cooldown' | 'stopped'; text: string } | null {
  if (typeof state.cooldownUntilMs === 'number' && state.cooldownUntilMs > nowMs) {
    const sec = Math.max(1, Math.ceil((state.cooldownUntilMs - nowMs) / 1000));
    return { kind: 'cooldown', text: isZh ? `波次冷却中，约 ${sec} 秒后自动继续` : `Cooling down, resuming in ~${sec}s` };
  }
  const reason = state.lastStopReason?.trim();
  return reason ? { kind: 'stopped', text: reason } : null;
}

export function formatAutopilotHeaderBadge(
  state: ThreadAutopilotState | undefined | null,
  nowMs: number,
  isZh: boolean,
): AutopilotHeaderBadge | null {
  if (!state?.enabled) return null;
  if (typeof state.cooldownUntilMs === 'number' && state.cooldownUntilMs > nowMs) {
    const sec = Math.max(1, Math.ceil((state.cooldownUntilMs - nowMs) / 1000));
    return { kind: 'cooldown', shortLabel: `${sec}s`, fullLabel: isZh ? `冷却中 ${sec}s` : `Cooldown ${sec}s`, cooldownRemainingSec: sec };
  }
  const cfg = normalizeAutopilotConfig(state.config);
  const ratio = `${state.wavesToday}/${cfg.maxWavesPerDay}`;
  return { kind: 'active', shortLabel: ratio, fullLabel: isZh ? `自动波次 ${ratio}` : `Auto ${ratio}` };
}

const SUMMARY_PREFIX_RE = /^(?:【每日波次总结】|\[Daily Wave Summary\])\s*/i;

export function parseAutopilotSummaryNotice(text: string): AutopilotSummaryNotice | null {
  const raw = (text || '').trim();
  if (!raw || !SUMMARY_PREFIX_RE.test(raw)) return null;
  const body = raw.replace(SUMMARY_PREFIX_RE, '').trim();
  let dayKey: string | undefined;
  let wavesText: string | undefined;
  let nextWaveText: string | undefined;
  let reason = '';
  for (const part of body.split(/[｜|]/).map((s) => s.trim()).filter(Boolean)) {
    const dateM = part.match(/^(?:日期|Date)\s*[：:]\s*(.+)$/i);
    if (dateM) { dayKey = dateM[1].trim(); continue; }
    const wavesM = part.match(/^(?:已完成波次|Completed Waves|Waves)\s*[：:]\s*(.+)$/i);
    if (wavesM) { wavesText = wavesM[1].trim(); continue; }
    const nextM = part.match(/^(?:下一波次|Next Wave)\s*[：:]\s*(.+)$/i);
    if (nextM) { nextWaveText = nextM[1].trim(); continue; }
    const reasonM = part.match(/^(?:收口原因|Stop Reason|Reason)\s*[：:]\s*(.+)$/i);
    if (reasonM) { reason = reasonM[1].trim(); }
  }
  return { dayKey, wavesText, nextWaveText, reason: reason || body || raw, rawText: raw };
}
