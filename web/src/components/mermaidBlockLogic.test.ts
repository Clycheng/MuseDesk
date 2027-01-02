import { describe, expect, it } from 'vitest';
import {
  buildMermaidCacheKey,
  canShowMermaidDiagramActions,
  formatMermaidError,
  resolveMermaidViewState,
} from '@/components/mermaidBlockLogic';

describe('mermaidBlockLogic', () => {
  it('builds theme-scoped cache keys', () => {
    expect(buildMermaidCacheKey('graph TD; A-->B;', false)).toBe('light::graph TD; A-->B;');
    expect(buildMermaidCacheKey('graph TD; A-->B;', true)).toBe('dark::graph TD; A-->B;');
  });

  it('formats single-line errors from Error instances, strings, and empty values', () => {
    expect(formatMermaidError(new Error('Syntax error\nline 2\nline 3'))).toBe('Syntax error');
    expect(formatMermaidError('Parse failed\nstack')).toBe('Parse failed');
    expect(formatMermaidError(new Error('\nsecond line'))).toBe('Mermaid syntax error');
    expect(formatMermaidError('')).toBe('Mermaid syntax error');
    expect(formatMermaidError(null)).toBe('Mermaid syntax error');
  });

  it('resolves view state in strict priority: streaming > code > error > loading > diagram', () => {
    expect(
      resolveMermaidViewState({ streaming: true, mode: 'code', error: 'err', rendering: true, hasDiagram: false }),
    ).toBe('streaming');
    expect(
      resolveMermaidViewState({ streaming: false, mode: 'code', error: 'err', rendering: true, hasDiagram: false }),
    ).toBe('code');
    expect(
      resolveMermaidViewState({ streaming: false, mode: 'diagram', error: 'err', rendering: true, hasDiagram: true }),
    ).toBe('error');
    expect(
      resolveMermaidViewState({ streaming: false, mode: 'diagram', error: null, rendering: true, hasDiagram: true }),
    ).toBe('loading');
    expect(
      resolveMermaidViewState({ streaming: false, mode: 'diagram', error: null, rendering: false, hasDiagram: false }),
    ).toBe('loading');
    expect(
      resolveMermaidViewState({ streaming: false, mode: 'diagram', error: null, rendering: false, hasDiagram: true }),
    ).toBe('diagram');
  });

  it('shows diagram actions only when diagram is ready, visible, and error-free', () => {
    expect(canShowMermaidDiagramActions({ streaming: false, mode: 'diagram', error: null, hasDiagram: true })).toBe(true);
    expect(canShowMermaidDiagramActions({ streaming: true, mode: 'diagram', error: null, hasDiagram: true })).toBe(false);
    expect(canShowMermaidDiagramActions({ streaming: false, mode: 'code', error: null, hasDiagram: true })).toBe(false);
    expect(canShowMermaidDiagramActions({ streaming: false, mode: 'diagram', error: 'bad', hasDiagram: true })).toBe(false);
    expect(canShowMermaidDiagramActions({ streaming: false, mode: 'diagram', error: null, hasDiagram: false })).toBe(false);
  });
});
