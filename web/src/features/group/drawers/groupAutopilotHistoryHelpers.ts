import type { ThreadAutopilotWaveOutcome, ThreadAutopilotWaveRecord } from '@/types/musedesk';

export const MAX_AUTOPILOT_RECENT_WAVES = 10;
export const MAX_AUTOPILOT_PRE_WAVE_SIGNALS = 5;
export const MAX_AUTOPILOT_SIGNAL_RUNES = 160;

const VALID_WAVE_OUTCOMES = new Set<ThreadAutopilotWaveOutcome>([
  'completed',
  'budget_exhausted',
  'stalled',
  'resource_guard',
]);

function nonNegInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

function clipReason(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const chars = Array.from(trimmed);
  return chars.length > 120 ? chars.slice(0, 120).join('') : trimmed;
}

export function parseAutopilotRecentWaves(raw: unknown): ThreadAutopilotWaveRecord[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: ThreadAutopilotWaveRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const outcome = typeof obj.outcome === 'string' ? (obj.outcome.trim() as ThreadAutopilotWaveOutcome) : undefined;
    if (!outcome || !VALID_WAVE_OUTCOMES.has(outcome)) continue;
    const reason = clipReason(obj.reason);
    out.push({
      waveIndex: Math.max(1, nonNegInt(obj.waveIndex)),
      outcome,
      turns: nonNegInt(obj.turns),
      signalCount: nonNegInt(obj.signalCount),
      finishedAtMs: nonNegInt(obj.finishedAtMs),
      ...(reason ? { reason } : {}),
    });
    if (out.length >= MAX_AUTOPILOT_RECENT_WAVES) break;
  }
  return out.length > 0 ? out : undefined;
}

export function parseAutopilotLastSignals(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const chars = Array.from(trimmed);
    const clipped = chars.length > MAX_AUTOPILOT_SIGNAL_RUNES ? chars.slice(0, MAX_AUTOPILOT_SIGNAL_RUNES).join('') : trimmed;
    if (seen.has(clipped)) continue;
    seen.add(clipped);
    out.push(clipped);
    if (out.length >= MAX_AUTOPILOT_PRE_WAVE_SIGNALS) break;
  }
  return out.length > 0 ? out : undefined;
}

export function formatAutopilotWaveOutcome(
  outcome: ThreadAutopilotWaveOutcome,
  isZh: boolean,
): { label: string; tone: 'emerald' | 'amber' | 'red' } {
  switch (outcome) {
    case 'completed':
      return { label: isZh ? '已完成' : 'Completed', tone: 'emerald' };
    case 'budget_exhausted':
      return { label: isZh ? '达日预算' : 'Budget cap', tone: 'amber' };
    case 'resource_guard':
      return { label: isZh ? '资源保护' : 'Guard paused', tone: 'amber' };
    default:
      return { label: isZh ? '已熔断' : 'Stalled', tone: 'red' };
  }
}

export function formatAutopilotWaveTime(finishedAtMs: number): string {
  if (!Number.isFinite(finishedAtMs) || finishedAtMs <= 0) return '';
  const d = new Date(finishedAtMs);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
