import { describe, expect, it } from 'vitest';
import {
  classifyGenesisError,
  isNodeVersionBelowMin,
  sanitizeGenesisErrorMessage,
  truncateGenesisChars,
} from './genesisStageDiagnostics';
import {
  classifyGenesisError as reExportedClassify,
  computeAsymptoticProgress,
  extractIntentKeywords,
  isNodeVersionBelowMin as reExportedVersionCheck,
  sanitizeGenesisErrorMessage as reExportedSanitize,
  syncGreetingWithName,
} from './genesisStageHelpers';

describe('genesisStageDiagnostics & genesisStageHelpers re-exports', () => {
  it('checks semver bounds with v-prefix, prerelease/build tags, 2-part versions, and safe invalid fallback', () => {
    expect(isNodeVersionBelowMin('v0.5.9', 0, 6, 0)).toBe(true);
    expect(isNodeVersionBelowMin('0.5', 0, 6, 0)).toBe(true);
    expect(isNodeVersionBelowMin('V0.6.0-rc.1', 0, 6, 0)).toBe(false);
    expect(isNodeVersionBelowMin('0.6.1+build.42', 0, 6, 0)).toBe(false);
    expect(isNodeVersionBelowMin('', 0, 6, 0)).toBe(false);
    expect(isNodeVersionBelowMin(undefined, 0, 6, 0)).toBe(false);
    expect(isNodeVersionBelowMin('dev-local', 0, 6, 0)).toBe(false);
    expect(isNodeVersionBelowMin('0.5.0.1', 0, 6, 0)).toBe(false);
  });

  it('classifies all genesis error codes including legacy aliases', () => {
    expect(classifyGenesisError('node_upgrade_required')).toBe('upgrade_required');
    expect(classifyGenesisError('node_version_too_old')).toBe('upgrade_required');
    expect(classifyGenesisError('genesis_start_timeout')).toBe('start_timeout');
    expect(classifyGenesisError('genesis_stalled')).toBe('stalled');
    expect(classifyGenesisError('act1_timeout')).toBe('stalled');
    expect(classifyGenesisError('timeout')).toBe('stalled');
    expect(classifyGenesisError('no_ready_engine')).toBe('no_ready_engine');
    expect(classifyGenesisError('genesis_in_progress')).toBe('in_progress');
    expect(classifyGenesisError('unknown_err')).toBe('generic');
  });

  it('sanitizes stack lines, secrets, Unix/Windows paths, and truncates safely at 160 Unicode chars', () => {
    const raw = [
      'at foo (/Users/dev/app.ts:10)',
      'goroutine 12 [running]:',
      'Auth failed Bearer secretToken123 sk-live12345678 AIzaSyABCDEFGHIJKLM /Users/alice/secret.env C:\\Users\\bob\\key.txt',
    ].join('\n');
    const clean = sanitizeGenesisErrorMessage(raw, '默认回退');
    expect(clean).toContain('Bearer [redacted]');
    expect(clean).not.toContain('secretToken123');
    expect(clean).not.toContain('sk-live12345678');
    expect(clean).not.toContain('AIzaSy');
    expect(clean).not.toContain('/Users/alice');
    expect(clean).not.toContain('C:\\Users\\bob');
    expect(clean).toContain('[redacted-key]');
    expect(clean).toContain('[local-path]');

    expect(sanitizeGenesisErrorMessage('at foo\ngoroutine 1 [running]:', '默认回退')).toBe('默认回退');
    const longEmoji = '🚀'.repeat(200);
    const truncated = sanitizeGenesisErrorMessage(longEmoji, 'fallback');
    expect(Array.from(truncated).length).toBe(160);
    expect(truncated.endsWith('…')).toBe(true);
    expect(truncateGenesisChars('短文本', 10)).toBe('短文本');
  });

  it('preserves genesisStageHelpers re-exports and core intent/progress/greeting helpers', () => {
    expect(reExportedClassify).toBe(classifyGenesisError);
    expect(reExportedVersionCheck).toBe(isNodeVersionBelowMin);
    expect(reExportedSanitize).toBe(sanitizeGenesisErrorMessage);

    expect(extractIntentKeywords('help our Growth analyst with ROI and SQL', ['/tmp/q4-report.pdf'], 4)).toEqual([
      'q4-report.pdf', 'Growth', 'analyst', 'ROI',
    ]);
    expect(computeAsymptoticProgress({ rawProgress: 10, act: 'act1_identity', elapsedMs: 0, mode: 'create', convergingStep: 4 })).toBe(100);
    expect(computeAsymptoticProgress({ rawProgress: 99, act: 'act4_ready', elapsedMs: 999_999, mode: 'create', convergingStep: 0 })).toBeLessThanOrEqual(96);
    expect(syncGreetingWithName('你好，我是林澄，请指教林澄', '林澄', '代码审查')).toBe('你好，我是代码审查，请指教代码审查');
  });
});
