import { describe, expect, it } from 'vitest';
import {
  buildCitedLocalFile,
  canExpandPreviewModal,
  derivePreviewInitialState,
  resolveDelimitedSeparator,
  shouldShowSandboxNotice,
} from './localFilePreviewHelpers';

describe('localFilePreviewHelpers', () => {
  it('derives initial preview state across HTML, Markdown, delimited table, and plain code files', () => {
    expect(derivePreviewInitialState({ isHTML: true, isMarkdown: false, delimitedKind: null })).toEqual({
      viewMode: 'preview',
      viewport: 'desktop',
      expanded: true,
      tableQuery: '',
    });

    expect(derivePreviewInitialState({ isHTML: false, isMarkdown: true, delimitedKind: null })).toEqual({
      viewMode: 'preview',
      viewport: 'desktop',
      expanded: false,
      tableQuery: '',
    });

    expect(derivePreviewInitialState({ isHTML: false, isMarkdown: false, delimitedKind: 'csv' })).toEqual({
      viewMode: 'preview',
      viewport: 'desktop',
      expanded: false,
      tableQuery: '',
    });

    expect(derivePreviewInitialState({ isHTML: false, isMarkdown: false, delimitedKind: null })).toEqual({
      viewMode: 'source',
      viewport: 'desktop',
      expanded: false,
      tableQuery: '',
    });
  });

  it('builds cited local file objects with empty-path guard and image detection', () => {
    expect(buildCitedLocalFile({ path: '', name: 'a.png', size: 10 }, 'png')).toBeNull();

    expect(buildCitedLocalFile({ path: '/repo/shot.png', name: 'shot.png', size: 2048 }, 'png')).toEqual({
      path: '/repo/shot.png',
      name: 'shot.png',
      ext: 'png',
      size: 2048,
      isImage: true,
    });

    expect(buildCitedLocalFile({ path: '/repo/notes', name: 'notes', size: 0 }, '')).toEqual({
      path: '/repo/notes',
      name: 'notes',
      ext: undefined,
      size: undefined,
      isImage: false,
    });
  });

  it('evaluates expand eligibility, delimited separators, and HTML sandbox notice gating', () => {
    expect(canExpandPreviewModal({ isHTML: true, isPDF: false, isText: false })).toBe(true);
    expect(canExpandPreviewModal({ isHTML: false, isPDF: true, isText: false })).toBe(true);
    expect(canExpandPreviewModal({ isHTML: false, isPDF: false, isText: true })).toBe(true);
    expect(canExpandPreviewModal({ isHTML: false, isPDF: false, isText: false })).toBe(false);

    expect(resolveDelimitedSeparator('csv')).toBe(',');
    expect(resolveDelimitedSeparator('tsv')).toBe('\t');
    expect(resolveDelimitedSeparator(null)).toBeNull();

    expect(shouldShowSandboxNotice(true, true)).toBe(true);
    expect(shouldShowSandboxNotice(false, true)).toBe(false);
    expect(shouldShowSandboxNotice(true, false)).toBe(false);
  });
});
