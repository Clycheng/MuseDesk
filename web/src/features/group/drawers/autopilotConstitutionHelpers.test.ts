import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { type Locale, useI18nStore } from '@/lib/i18n';
import type { AutopilotConstitutionDoc } from '@/types/musedesk';
import {
  formatAutopilotConstitutionBytes,
  formatAutopilotConstitutionError,
  matchesConstitutionDocPath,
  MAX_AUTOPILOT_CONSTITUTION_BYTES,
  measureUtf8Bytes,
  parseAutopilotConstitutionDoc,
} from './autopilotConstitutionHelpers';
import { GroupAutopilotConstitutionModal } from './GroupAutopilotConstitutionModal';
import { GroupAutopilotConstitutionPanel } from './GroupAutopilotConstitutionPanel';
import { resolveThreadAutopilot } from './groupAutopilotHelpers';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 15A: autopilotConstitutionHelpers & modal/panel SSR (pure Node)', () => {
  it('measures multi-byte UTF-8 accurately and formats byte quota', () => {
    expect(measureUtf8Bytes('')).toBe(0);
    expect(measureUtf8Bytes('hello')).toBe(5);
    expect(measureUtf8Bytes('你好')).toBe(6);
    expect(measureUtf8Bytes('🚀')).toBe(4);
    expect(measureUtf8Bytes('中'.repeat(10923))).toBe(32769);
    expect(measureUtf8Bytes('中'.repeat(10923))).toBeGreaterThan(MAX_AUTOPILOT_CONSTITUTION_BYTES);
    expect(formatAutopilotConstitutionBytes(0)).toBe('0 / 32,768 B');
    expect(formatAutopilotConstitutionBytes(1024)).toBe('1,024 / 32,768 B');
  });

  it('parses runtime.autopilotConstitution payloads including conflict/truncated and degrades malformed inputs', () => {
    expect(parseAutopilotConstitutionDoc(null, 'h1:g_1')).toBeNull();
    expect(parseAutopilotConstitutionDoc([], 'h1:g_1')).toBeNull();
    expect(parseAutopilotConstitutionDoc({ action: 'invalid' }, 'h1:g_1')).toBeNull();
    expect(parseAutopilotConstitutionDoc({ action: 'read' }, '   ')).toBeNull();

    const readDoc = parseAutopilotConstitutionDoc(
      {
        constitutionPath: ' EVOLUTION.md ',
        found: true,
        content: '# Rules\n',
        sha256: ' abc123 ',
        sizeBytes: 8,
        truncated: false,
        action: 'read',
        saved: false,
      },
      'h1:g_1',
      1735800000000,
    );
    expect(readDoc).toEqual({
      threadId: 'h1:g_1',
      constitutionPath: 'EVOLUTION.md',
      found: true,
      content: '# Rules\n',
      sha256: 'abc123',
      sizeBytes: 8,
      truncated: false,
      action: 'read',
      saved: false,
      updatedAtMs: 1735800000000,
    });

    const conflictDoc = parseAutopilotConstitutionDoc(
      {
        constitutionPath: 'EVOLUTION.md',
        found: true,
        content: '# Latest Disk\n',
        sha256: 'disksha',
        sizeBytes: 14,
        truncated: false,
        action: 'save',
        saved: false,
        errorCode: 'conflict',
        error: 'changed on disk',
      },
      'h1:g_1',
      1735800001000,
    );
    expect(conflictDoc?.errorCode).toBe('conflict');
    expect(conflictDoc?.content).toBe('# Latest Disk\n');
    expect(conflictDoc?.sha256).toBe('disksha');

    const unknownCodeDoc = parseAutopilotConstitutionDoc(
      { action: 'read', truncated: true, errorCode: 'unknown_future_code', sizeBytes: 40000 },
      'h1:g_1',
      1735800002000,
    );
    expect(unknownCodeDoc?.truncated).toBe(true);
    expect(unknownCodeDoc?.errorCode).toBeUndefined();
  });

  it('formats all 6 constitution error codes cleanly in ZH and EN (0 CJK)', () => {
    const codes = ['conflict', 'truncated', 'too_large', 'invalid_path', 'invalid_utf8', 'not_found'] as const;
    for (const code of codes) {
      const zh = formatAutopilotConstitutionError(code, undefined, true);
      const en = formatAutopilotConstitutionError(code, undefined, false);
      expect(zh.length).toBeGreaterThan(0);
      expect(en.length).toBeGreaterThan(0);
      expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    }
    expect(formatAutopilotConstitutionError(undefined, 'custom err', false)).toBe('custom err');
    expect(formatAutopilotConstitutionError(undefined, '', false)).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('renders panel edit button and modal states (normal/truncated/conflict/loading) in ZH and EN (0 CJK)', () => {
    const mountedAp = { ...resolveThreadAutopilot(undefined), constitutionFound: true };
    useI18nStore.setState({ locale: 'zh-CN' });
    const panelZh = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionPanel, {
        autopilot: mountedAp,
        hostOffline: false,
        onSaveConstitutionPath: () => {},
        onOpenConstitutionEditor: () => {},
      }),
    );
    expect(panelZh).toContain('data-testid="group-autopilot-constitution-edit"');
    expect(panelZh).toContain('查看 / 编辑');

    useI18nStore.setState({ locale: 'en' });
    const panelEn = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionPanel, {
        autopilot: mountedAp,
        hostOffline: true,
        onSaveConstitutionPath: () => {},
        onOpenConstitutionEditor: () => {},
      }),
    );
    expect(panelEn).toContain('View / Edit');
    expect(panelEn).toContain('disabled=""');
    expect(panelEn).not.toMatch(/[\u4e00-\u9fff]/);

    const baseDoc: AutopilotConstitutionDoc = {
      threadId: 'h1:g_1',
      constitutionPath: 'EVOLUTION.md',
      found: true,
      content: '# Mission\nShip fast.\n',
      sha256: 'abc123',
      sizeBytes: 21,
      truncated: false,
      action: 'read',
      saved: false,
      updatedAtMs: 1735800000000,
    };
    const modalEn = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionModal, {
        constitutionPath: 'EVOLUTION.md',
        hostOffline: false,
        doc: baseDoc,
        onRead: () => true,
        onSave: () => true,
        onClose: () => {},
      }),
    );
    expect(modalEn).toContain('data-testid="group-autopilot-constitution-modal"');
    expect(modalEn).toContain('data-testid="group-autopilot-constitution-textarea"');
    expect(modalEn).toContain('21 / 32,768 B');
    expect(modalEn).not.toMatch(/[\u4e00-\u9fff]/);

    const truncatedEn = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionModal, {
        constitutionPath: 'EVOLUTION.md',
        hostOffline: false,
        doc: { ...baseDoc, truncated: true, sha256: '', sizeBytes: 40000 },
        onRead: () => true,
        onSave: () => true,
        onClose: () => {},
      }),
    );
    expect(truncatedEn).toContain('data-testid="group-autopilot-constitution-truncated"');
    expect(truncatedEn).toContain('readOnly=""');
    expect(truncatedEn).toContain('data-testid="group-autopilot-constitution-modal-save" disabled=""');
    expect(truncatedEn).not.toMatch(/[\u4e00-\u9fff]/);

    const conflictEn = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionModal, {
        constitutionPath: 'EVOLUTION.md',
        hostOffline: false,
        doc: { ...baseDoc, action: 'save', errorCode: 'conflict', content: '# Newer' },
        onRead: () => true,
        onSave: () => true,
        onClose: () => {},
      }),
    );
    expect(conflictEn).toContain('data-testid="group-autopilot-constitution-conflict"');
    expect(conflictEn).toContain('data-testid="group-autopilot-constitution-reload"');
    expect(conflictEn).toContain('Reload Latest');
    expect(conflictEn).not.toMatch(/[\u4e00-\u9fff]/);

    useI18nStore.setState({ locale: 'zh-CN' });
    const loadingZh = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionModal, {
        constitutionPath: 'EVOLUTION.md',
        hostOffline: false,
        doc: null,
        onRead: () => true,
        onSave: () => true,
        onClose: () => {},
      }),
    );
    expect(loadingZh).toContain('data-testid="group-autopilot-constitution-loading"');
    expect(loadingZh).toContain('正在读取宪法文件');

    // P2-1: read error forces readOnly textarea and disabled Save button (EN 0 CJK)
    useI18nStore.setState({ locale: 'en' });
    const readErrEn = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionModal, {
        constitutionPath: 'EVOLUTION.md',
        hostOffline: false,
        doc: { ...baseDoc, action: 'read', errorCode: 'invalid_utf8', content: '', sha256: '' },
        onRead: () => true,
        onSave: () => true,
        onClose: () => {},
      }),
    );
    expect(readErrEn).toContain('data-testid="group-autopilot-constitution-modal-error"');
    expect(readErrEn).toContain('readOnly=""');
    expect(readErrEn).toContain('data-testid="group-autopilot-constitution-modal-save" disabled=""');
    expect(readErrEn).not.toMatch(/[\u4e00-\u9fff]/);

    // P2-2: stale cached doc from another constitutionPath must not leak into editor
    expect(matchesConstitutionDocPath(baseDoc, 'EVOLUTION.md')).toBe(true);
    expect(matchesConstitutionDocPath({ ...baseDoc, constitutionPath: '' }, 'docs/NEW.md')).toBe(true);
    expect(matchesConstitutionDocPath(baseDoc, 'docs/NEW.md')).toBe(false);
    expect(matchesConstitutionDocPath(null, 'EVOLUTION.md')).toBe(false);

    const stalePathEn = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionModal, {
        constitutionPath: 'docs/NEW.md',
        hostOffline: false,
        doc: { ...baseDoc, constitutionPath: 'OLD.md', content: '# Old Stale Content' },
        onRead: () => true,
        onSave: () => true,
        onClose: () => {},
      }),
    );
    expect(stalePathEn).toContain('data-testid="group-autopilot-constitution-loading"');
    expect(stalePathEn).not.toContain('# Old Stale Content');
    expect(stalePathEn).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
