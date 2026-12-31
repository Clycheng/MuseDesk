import { describe, expect, it } from 'vitest';
import {
  buildLandingInstallCommand,
  DEFAULT_LANDING_ORIGIN,
  resolveLandingIsZh,
  resolveLandingOrigin,
} from './trustAndStartHelpers';

describe('trustAndStartHelpers', () => {
  it('resolves landing locale with explicit prop taking priority over store locale', () => {
    expect(resolveLandingIsZh('zh-CN', 'en')).toBe(true);
    expect(resolveLandingIsZh('en', 'zh-CN')).toBe(false);
    expect(resolveLandingIsZh(undefined, 'zh-CN')).toBe(true);
    expect(resolveLandingIsZh(undefined, 'en')).toBe(false);
  });

  it('preserves http/https origins and falls back to musedesk.cc for empty or non-http origins', () => {
    expect(resolveLandingOrigin('https://demo.musedesk.cc')).toBe('https://demo.musedesk.cc');
    expect(resolveLandingOrigin('http://127.0.0.1:4173')).toBe('http://127.0.0.1:4173');
    expect(resolveLandingOrigin('')).toBe(DEFAULT_LANDING_ORIGIN);
    expect(resolveLandingOrigin('file:///index.html')).toBe(DEFAULT_LANDING_ORIGIN);
    expect(resolveLandingOrigin(undefined)).toBe(DEFAULT_LANDING_ORIGIN);
  });

  it('builds exact Unix and Windows pairing install commands', () => {
    expect(buildLandingInstallCommand('unix', 'https://musedesk.cc')).toBe(
      'curl -fsSL https://musedesk.cc/install.sh | sh -s -- --pair YOUR_PAIR_CODE',
    );
    const winCmd = buildLandingInstallCommand('windows', 'https://musedesk.cc');
    expect(winCmd).toContain('https://musedesk.cc');
    expect(winCmd).toContain('YOUR_PAIR_CODE');
    expect(winCmd).toContain('install.ps1');
  });
});
