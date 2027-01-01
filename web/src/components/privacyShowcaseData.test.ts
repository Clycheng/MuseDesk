import { describe, expect, it } from 'vitest';
import {
  buildCloudMetadataRows,
  buildImageStreamSteps,
  buildPrivacyGuarantees,
  buildPrivacyLocalVaultItems,
  type PickFourLangFn,
  type PrivacyIconKey,
} from './privacyShowcaseData';

const VALID_ICON_KEYS = new Set<PrivacyIconKey>(['code', 'database', 'key', 'hardDrive', 'eyeOff', 'wifi', 'shield']);

const LOCALE_PICKERS: Array<[string, PickFourLangFn]> = [
  ['zh', (zh) => zh],
  ['en', (_zh, en) => en],
  ['ja', (zh, en, ja) => ja ?? en ?? zh],
  ['ko', (zh, en, _ja, ko) => ko ?? en ?? zh],
];

describe('privacyShowcaseData', () => {
  it('builds non-empty 4-locale local vault items and security guarantees with valid icon keys', () => {
    for (const [, pick] of LOCALE_PICKERS) {
      const vault = buildPrivacyLocalVaultItems(pick);
      expect(vault).toHaveLength(4);
      for (const item of vault) {
        expect(VALID_ICON_KEYS.has(item.iconKey)).toBe(true);
        expect(item.label.trim().length).toBeGreaterThan(0);
      }

      const guarantees = buildPrivacyGuarantees(pick);
      expect(guarantees).toHaveLength(4);
      for (const g of guarantees) {
        expect(VALID_ICON_KEYS.has(g.iconKey)).toBe(true);
        expect(g.badge.trim().length).toBeGreaterThan(0);
        expect(g.title.trim().length).toBeGreaterThan(0);
        expect(g.desc.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('builds cloud metadata rows and image stream steps with preserved protocol/limit facts', () => {
    for (const [, pick] of LOCALE_PICKERS) {
      const rows = buildCloudMetadataRows(pick);
      expect(rows).toHaveLength(3);
      expect(rows.map((r) => r.schema)).toEqual(['email · hash', 'name · tokenHash', 'date · count']);
      for (const r of rows) expect(r.label.trim().length).toBeGreaterThan(0);

      const steps = buildImageStreamSteps(pick);
      expect(steps).toHaveLength(3);
      expect(steps[1].subtitle).toContain('≤12MB');
      for (const s of steps) {
        expect(s.title.trim().length).toBeGreaterThan(0);
        expect(s.subtitle.trim().length).toBeGreaterThan(0);
        expect(s.titleCls.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
