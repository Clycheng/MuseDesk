import { describe, expect, it } from 'vitest';
import { ANDROID_APK_URL, VOICE_PRESETS } from './landingStageData';
import {
  getPresetDecision,
  MOBILE_NAV_TABS,
  resolveActiveVoicePreset,
  resolveMobileStageCta,
  setPresetDecision,
} from './mobileSecretaryHelpers';

describe('mobileSecretaryHelpers', () => {
  it('resolves voice presets by id and falls back to the first preset for unknown ids', () => {
    expect(resolveActiveVoicePreset(VOICE_PRESETS[0].id).id).toBe(VOICE_PRESETS[0].id);
    if (VOICE_PRESETS.length > 1) {
      expect(resolveActiveVoicePreset(VOICE_PRESETS[1].id).id).toBe(VOICE_PRESETS[1].id);
    }
    expect(resolveActiveVoicePreset('nonexistent_preset_id').id).toBe(VOICE_PRESETS[0].id);
  });

  it('tracks and resets per-preset approval decisions immutably without cross-preset leakage', () => {
    const empty = {};
    expect(getPresetDecision(empty, 'p1')).toBe('pending');

    const approvedP1 = setPresetDecision(empty, 'p1', 'approved');
    expect(empty).toEqual({});
    expect(getPresetDecision(approvedP1, 'p1')).toBe('approved');
    expect(getPresetDecision(approvedP1, 'p2')).toBe('pending');

    const rejectedP2 = setPresetDecision(approvedP1, 'p2', 'rejected');
    expect(getPresetDecision(rejectedP2, 'p1')).toBe('approved');
    expect(getPresetDecision(rejectedP2, 'p2')).toBe('rejected');

    const resetP1 = setPresetDecision(rejectedP2, 'p1', 'pending');
    expect(getPresetDecision(resetP1, 'p1')).toBe('pending');
    expect(getPresetDecision(resetP1, 'p2')).toBe('rejected');
  });

  it('exposes 4 Android nav tabs and splits zh APK download vs en guide CTA', () => {
    expect(MOBILE_NAV_TABS).toHaveLength(4);
    expect(MOBILE_NAV_TABS.map((t) => t.id)).toEqual(['messages', 'todo', 'team', 'me']);
    expect(MOBILE_NAV_TABS.filter((t) => t.active).map((t) => t.id)).toEqual(['messages']);
    for (const tab of MOBILE_NAV_TABS) {
      expect(tab.zh.length).toBeGreaterThan(0);
      expect(tab.en.length).toBeGreaterThan(0);
    }

    expect(resolveMobileStageCta(true)).toEqual({
      kind: 'download',
      href: ANDROID_APK_URL,
      download: 'MuseDesk-android.apk',
      label: '下载 Android App',
    });
    expect(resolveMobileStageCta(false)).toEqual({
      kind: 'guide',
      to: '/guides/control-claude-code-codex-from-phone-without-ssh',
      label: 'See phone & WeChat workflow',
    });
  });
});
