import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSvgDataUrl,
  computePngExportLayout,
  exportMermaidSvgToPng,
  MERMAID_PNG_DARK_BG,
  MERMAID_PNG_LIGHT_BG,
  MERMAID_PNG_MAX_EDGE,
  normalizeMermaidSvgForRaster,
  parseSvgDimensions,
} from './mermaidExport';

describe('Wave 18B: mermaidExport pure helpers & canvas 2x PNG export (pure Node)', () => {
  const originalDocument = globalThis.document;
  const originalImage = globalThis.Image;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  afterEach(() => {
    Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true });
    Object.defineProperty(globalThis, 'Image', { value: originalImage, configurable: true });
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('parses SVG dimensions from viewBox, pixel attributes, cached fallback, and 800x450 default', () => {
    expect(parseSvgDimensions('<svg viewBox="0 0 640 360" width="100%"></svg>')).toEqual({ width: 640, height: 360 });
    expect(parseSvgDimensions('<svg width="420px" height="240px"></svg>')).toEqual({ width: 420, height: 240 });
    expect(parseSvgDimensions('<svg width="100%" height="100%"></svg>', 500, 300)).toEqual({ width: 500, height: 300 });
    expect(parseSvgDimensions('<svg width="100%"></svg>')).toEqual({ width: 800, height: 450 });
  });

  it('computes 2x padded layout and proportionally clamps huge diagrams to <= 4096px max edge', () => {
    const normal = computePngExportLayout(400, 200);
    expect(normal.canvasWidth).toBe((400 + 48) * 2);
    expect(normal.canvasHeight).toBe((200 + 48) * 2);
    expect(normal.drawWidth).toBe(800);
    expect(normal.drawHeight).toBe(400);
    expect(normal.drawX).toBe(48);
    expect(normal.drawY).toBe(48);

    const huge = computePngExportLayout(3000, 1500);
    expect(huge.canvasWidth).toBeLessThanOrEqual(MERMAID_PNG_MAX_EDGE);
    expect(huge.canvasHeight).toBeLessThanOrEqual(MERMAID_PNG_MAX_EDGE);
    expect(Math.max(huge.canvasWidth, huge.canvasHeight)).toBe(MERMAID_PNG_MAX_EDGE);
    expect(huge.drawWidth / huge.drawHeight).toBeCloseTo(2, 1);
  });

  it('normalizes xmlns and explicit pixel width/height and builds utf-8 SVG data URL', () => {
    const normalized = normalizeMermaidSvgForRaster('<svg width="100%" height="100%" viewBox="0 0 320 180"><g/></svg>', 320, 180);
    expect(normalized).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(normalized).toContain('width="320"');
    expect(normalized).toContain('height="180"');
    expect(normalized).not.toContain('width="100%"');

    const dataUrl = buildSvgDataUrl(normalized);
    expect(dataUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(dataUrl.slice('data:image/svg+xml;charset=utf-8,'.length))).toBe(normalized);
  });

  it('exports 2x PNG via toBlob/toDataURL safely and returns false on SSR, image error, or canvas SecurityError', async () => {
    Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true });
    expect(await exportMermaidSvgToPng({ svg: '<svg/>', isDark: false })).toBe(false);

    class MockImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) { queueMicrotask(() => this.onload?.()); }
    }
    Object.defineProperty(globalThis, 'Image', { value: MockImage, configurable: true });

    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const ctx = { fillStyle: '', fillRect, drawImage };
    const click = vi.fn();
    const removeChild = vi.fn();
    const anchor = { href: '', download: '', style: { display: '' }, click };
    const canvas = {
      width: 0, height: 0,
      getContext: vi.fn(() => ctx),
      toBlob: vi.fn((cb: (b: Blob | null) => void) => cb(new Blob(['png'], { type: 'image/png' }))),
      toDataURL: vi.fn(() => 'data:image/png;base64,AA=='),
    };
    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: vi.fn((tag: string) => (tag === 'canvas' ? canvas : anchor)),
        body: { appendChild: vi.fn(), removeChild },
      },
      configurable: true,
    });
    URL.createObjectURL = vi.fn(() => 'blob:png-1') as typeof URL.createObjectURL;
    const revokeSpy = vi.fn();
    URL.revokeObjectURL = revokeSpy;

    // Dark theme uses dark bg & toBlob + revokeObjectURL
    expect(await exportMermaidSvgToPng({ svg: '<svg viewBox="0 0 200 100"/>', isDark: true, filename: 'arch.png' })).toBe(true);
    expect(ctx.fillStyle).toBe(MERMAID_PNG_DARK_BG);
    expect(anchor.download).toBe('arch.png');
    expect(click).toHaveBeenCalledTimes(1);
    expect(removeChild).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:png-1');

    // Light theme + toDataURL fallback when toBlob returns null
    canvas.toBlob.mockImplementationOnce((cb: (b: Blob | null) => void) => cb(null));
    expect(await exportMermaidSvgToPng({ svg: '<svg viewBox="0 0 200 100"/>', isDark: false })).toBe(true);
    expect(ctx.fillStyle).toBe(MERMAID_PNG_LIGHT_BG);
    expect(click).toHaveBeenCalledTimes(2);

    // Canvas SecurityError caught cleanly -> returns false
    canvas.toBlob.mockImplementationOnce(() => { throw new Error('SecurityError: tainted canvas'); });
    canvas.toDataURL.mockImplementationOnce(() => { throw new Error('SecurityError: tainted canvas'); });
    expect(await exportMermaidSvgToPng({ svg: '<svg viewBox="0 0 200 100"/>', isDark: false })).toBe(false);

    // Image load error -> returns false
    class FailImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) { queueMicrotask(() => this.onerror?.()); }
    }
    Object.defineProperty(globalThis, 'Image', { value: FailImage, configurable: true });
    expect(await exportMermaidSvgToPng({ svg: '<svg viewBox="0 0 200 100"/>', isDark: false })).toBe(false);
  });
});
