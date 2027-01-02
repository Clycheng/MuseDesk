import { DEFAULT_AUTOPILOT_CONSTITUTION_PATH, normalizeAutopilotConfig } from '@/features/group/drawers/groupAutopilotHelpers';
import { formatAutopilotWaveOutcome, formatAutopilotWaveTime, MAX_AUTOPILOT_RECENT_WAVES } from '@/features/group/drawers/groupAutopilotHistoryHelpers';
import type { ThreadAutopilotState, ThreadAutopilotWaveRecord } from '@/types/musedesk';

export type AutopilotHistoryFilter = 'all' | 'issues';
export const AUTOPILOT_REASON_EXPAND_THRESHOLD = 48;

const SECRET_TOKEN_RE = /\b(?:sk-ant-|sk-proj-|sk-|ghp_|gho_|ghu_|ghs_|github_pat_|xox[baprs]-|AIza|AKIA)[A-Za-z0-9._-]{6,}\b/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;

function stripControlChars(raw: string, replacement = ' '): string {
  let out = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    out += code <= 0x1f || code === 0x7f ? replacement : ch;
  }
  return out;
}

export function redactSensitiveTokens(raw: string): string {
  return stripControlChars(raw, ' ').replace(BEARER_TOKEN_RE, 'Bearer [REDACTED]').replace(SECRET_TOKEN_RE, '[REDACTED]');
}

function sanitizeHeading(raw: string | undefined, isZh: boolean): string {
  const cleaned = redactSensitiveTokens(raw ?? '').replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '').trim();
  return cleaned || (isZh ? '未命名群聊' : 'Untitled Group');
}

function sanitizeInline(raw: string): string {
  return redactSensitiveTokens(raw).replace(/\s+/g, ' ').trim();
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function buildAutopilotReportFilename(groupName?: string, nowMs = Date.now()): string {
  const d = new Date(Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now());
  const ymd = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  const rawSlug = stripControlChars(groupName ?? '', '')
    .replace(/\.\./g, '-').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').replace(/^[.-]+|[.-]+$/g, '');
  const slug = Array.from(rawSlug).slice(0, 40).join('').replace(/^[.-]+|[.-]+$/g, '') || 'group';
  return `autopilot-report-${slug}-${ymd}.md`;
}

export function filterAutopilotWaves(items: ThreadAutopilotWaveRecord[] | undefined, filter: AutopilotHistoryFilter): ThreadAutopilotWaveRecord[] {
  const list = (items ?? []).slice(0, MAX_AUTOPILOT_RECENT_WAVES);
  return filter === 'issues' ? list.filter((rec) => rec.outcome !== 'completed') : list;
}

export interface BuildAutopilotWaveReportArgs {
  groupName?: string;
  autopilot: ThreadAutopilotState;
  isZh: boolean;
  generatedAtMs?: number;
}

export function buildAutopilotWaveReportMarkdown({ groupName, autopilot, isZh, generatedAtMs = Date.now() }: BuildAutopilotWaveReportArgs): string {
  const cfg = normalizeAutopilotConfig(autopilot.config);
  const cPath = cfg.constitutionPath || DEFAULT_AUTOPILOT_CONSTITUTION_PATH;
  const title = sanitizeHeading(groupName, isZh);
  const waveNo = autopilot.waveIndex > 0 ? autopilot.waveIndex : autopilot.enabled ? 1 : 0;
  const d = new Date(Number.isFinite(generatedAtMs) && generatedAtMs > 0 ? generatedAtMs : Date.now());
  const exportedAt = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const mountLabel =
    autopilot.constitutionFound === true ? (isZh ? '已挂载' : 'Mounted')
      : autopilot.constitutionFound === false ? (isZh ? '未发现' : 'Not found') : (isZh ? '未上报' : 'Not reported');

  const lines: string[] = [
    `# ${isZh ? 'Wave Autopilot 演进日报' : 'Wave Autopilot Report'} — ${title}`,
    '',
    `- ${isZh ? '导出时间' : 'Exported'}: ${exportedAt}`,
    `- ${isZh ? '巡航状态' : 'Autopilot'}: ${autopilot.enabled ? (isZh ? '已开启' : 'Active') : (isZh ? '未开启' : 'Off')}`,
    `- ${isZh ? '群产品宪法' : 'Constitution'}: \`${cPath}\` (${mountLabel})`,
    `- ${isZh ? '今日波次进度' : 'Progress'}: ${isZh ? `${autopilot.wavesToday}/${cfg.maxWavesPerDay} 波 · 当前第 ${waveNo} 波 · 第 ${autopilot.waveTurns}/${cfg.maxTurnsPerWave} 轮` : `${autopilot.wavesToday}/${cfg.maxWavesPerDay} waves today · Wave #${waveNo} · Turn ${autopilot.waveTurns}/${cfg.maxTurnsPerWave}`}`,
    `- ${isZh ? '安全阀配置' : 'Guardrails'}: ${isZh ? `连续失败 ${cfg.maxConsecutiveFailures} 次熔断 · 冷却 ${cfg.cooldownSec} 秒` : `${cfg.maxConsecutiveFailures} consecutive failures · ${cfg.cooldownSec}s cooldown`}`,
  ];
  if (autopilot.lastStopReason?.trim()) {
    lines.push(`- ${isZh ? '最近停机原因' : 'Last stop reason'}: ${sanitizeInline(autopilot.lastStopReason)}`);
  }

  const signals = (autopilot.lastSignals ?? []).slice(0, 5);
  lines.push('', `## ${isZh ? '0-Token 巡检信号' : 'Pre-Wave Patrol Signals (0-Token)'}`, '');
  if (signals.length === 0) lines.push(isZh ? '- 当前无检出异常信号' : '- No open patrol signals reported');
  else for (const sig of signals) lines.push(`- ${sanitizeInline(sig)}`);

  const waves = (autopilot.recentWaves ?? []).slice(0, MAX_AUTOPILOT_RECENT_WAVES);
  lines.push('', `## ${isZh ? '近期演进波次' : 'Recent Wave Runs'}`, '');
  if (waves.length === 0) {
    lines.push(isZh ? '- 暂无演进历史记录' : '- No wave runs recorded yet');
  } else {
    for (const rec of waves) {
      const outcome = formatAutopilotWaveOutcome(rec.outcome, isZh).label;
      const ts = formatAutopilotWaveTime(rec.finishedAtMs);
      const head = isZh
        ? `#${rec.waveIndex} · ${outcome} · ${rec.turns} 轮 · ${rec.signalCount} 信号${ts ? ` · ${ts}` : ''}`
        : `#${rec.waveIndex} · ${outcome} · ${rec.turns}t · ${rec.signalCount} sig${ts ? ` · ${ts}` : ''}`;
      lines.push(rec.reason?.trim() ? `- ${head} — ${sanitizeInline(rec.reason)}` : `- ${head}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function downloadMarkdownFile(filename: string, content: string): boolean {
  if (typeof document === 'undefined' || !document.body || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') {
    return false;
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  try {
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    try { a.click(); } finally { document.body.removeChild(a); }
    return true;
  } catch { return false; } finally { URL.revokeObjectURL(url); }
}
