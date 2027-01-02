import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ThreadAutopilotState } from '@/types/musedesk';
import {
  buildAutopilotReportFilename,
  buildAutopilotWaveReportMarkdown,
  downloadMarkdownFile,
  filterAutopilotWaves,
  redactSensitiveTokens,
} from './autopilotReportHelpers';

const sampleAutopilot: ThreadAutopilotState = {
  enabled: true,
  config: {
    maxWavesPerDay: 6,
    maxTurnsPerWave: 30,
    maxConsecutiveFailures: 2,
    cooldownSec: 60,
    constitutionPath: 'docs/EVOLUTION.md',
  },
  waveIndex: 3,
  wavesToday: 2,
  waveTurns: 4,
  consecutiveFailures: 1,
  handoffStreak: 0,
  constitutionFound: true,
  lastStopReason: 'Token leaked sk-ant-secret12345678 and Bearer eyJhbGciOiJIUzI1NiJ9',
  lastSignalCount: 2,
  lastSignals: [
    '[critical] Failed auth with ghp_abcdef1234567890',
    'Slow build check',
  ],
  recentWaves: [
    { waveIndex: 2, outcome: 'completed', turns: 8, signalCount: 1, finishedAtMs: Date.UTC(2027, 0, 2, 10, 0), reason: 'All tests passed' },
    { waveIndex: 1, outcome: 'stalled', turns: 5, signalCount: 2, finishedAtMs: Date.UTC(2027, 0, 2, 9, 0), reason: 'Retried with sk-proj-999999999999' },
  ],
};

describe('Wave 16A: autopilotReportHelpers (pure Node)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('builds redacted ZH and EN (0 CJK) Markdown reports without leaking secrets or absolute paths', () => {
    const fixedTs = Date.UTC(2027, 0, 2, 15, 30);
    const mdZh = buildAutopilotWaveReportMarkdown({
      groupName: '## 研发\n核心组',
      autopilot: sampleAutopilot,
      isZh: true,
      generatedAtMs: fixedTs,
    });
    expect(mdZh).toContain('# Wave Autopilot 演进日报 — 研发 核心组');
    expect(mdZh).toContain('`docs/EVOLUTION.md` (已挂载)');
    expect(mdZh).toContain('2/6 波');
    expect(mdZh).toContain('[REDACTED]');
    expect(mdZh).not.toContain('sk-ant-secret12345678');
    expect(mdZh).not.toContain('ghp_abcdef1234567890');
    expect(mdZh).not.toContain('sk-proj-999999999999');
    expect(mdZh).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(mdZh).not.toContain('/Users/');

    const mdEn = buildAutopilotWaveReportMarkdown({
      groupName: 'Core Team',
      autopilot: sampleAutopilot,
      isZh: false,
      generatedAtMs: fixedTs,
    });
    expect(mdEn).toContain('# Wave Autopilot Report — Core Team');
    expect(mdEn).toContain('`docs/EVOLUTION.md` (Mounted)');
    expect(mdEn).toContain('Pre-Wave Patrol Signals (0-Token)');
    expect(mdEn).toContain('Recent Wave Runs');
    expect(mdEn).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('sanitizes filenames against traversal, slashes, wildcards, and overlong names', () => {
    const ts = new Date(2027, 0, 2, 12, 0).getTime();
    expect(buildAutopilotReportFilename('../prod/api:v2*?<>"| \n', ts)).toBe('autopilot-report-prod-api-v2-20270102.md');
    expect(buildAutopilotReportFilename('   ///...   ', ts)).toBe('autopilot-report-group-20270102.md');
    const longName = buildAutopilotReportFilename('a'.repeat(80), ts);
    expect(longName).toBe(`autopilot-report-${'a'.repeat(40)}-20270102.md`);
    expect(redactSensitiveTokens('key=AIzaSyA1234567890')).toBe('key=[REDACTED]');
  });

  it('filters recent waves cleanly between all and issues-only', () => {
    expect(filterAutopilotWaves(sampleAutopilot.recentWaves, 'all').length).toBe(2);
    const issues = filterAutopilotWaves(sampleAutopilot.recentWaves, 'issues');
    expect(issues.length).toBe(1);
    expect(issues[0]?.outcome).toBe('stalled');
  });

  it('downloads Markdown file safely and always revokes object URL in finally (including on click error)', () => {
    // Pure Node without document returns false safely
    expect(downloadMarkdownFile('report.md', '# hi')).toBe(false);

    const createObjectURL = vi.fn(() => 'blob:mock-1');
    const revokeObjectURL = vi.fn();
    const click = vi.fn();
    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const anchor = { href: '', download: '', style: { display: '' }, click };
    vi.stubGlobal('document', {
      body: { appendChild, removeChild },
      createElement: vi.fn(() => anchor),
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);

    expect(downloadMarkdownFile('report.md', '# ok')).toBe(true);
    expect(anchor.download).toBe('report.md');
    expect(click).toHaveBeenCalledTimes(1);
    expect(removeChild).toHaveBeenCalledWith(anchor);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');

    // Even when click throws, removeChild and revokeObjectURL still run
    click.mockImplementationOnce(() => { throw new Error('blocked'); });
    expect(downloadMarkdownFile('report.md', '# err')).toBe(false);
    expect(removeChild).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
  });
});
