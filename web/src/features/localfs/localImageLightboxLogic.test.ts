import { describe, expect, it } from 'vitest';
import {
  buildLightboxCiteFile,
  clampLightboxZoom,
  LIGHTBOX_MAX_ZOOM,
  LIGHTBOX_MIN_ZOOM,
  resolveLightboxKeyAction,
  resolveLightboxNav,
  stepLightboxZoom,
} from './localImageLightboxLogic';

const sampleList = [
  { path: '/ws/a.png', name: 'a.png', size: 1024 },
  { path: '/ws/b.webp', name: 'b.webp', size: 2048 },
  { path: '/ws/c.jpg', name: 'c.jpg' },
];

describe('localImageLightboxLogic (pure Node)', () => {
  it('clamps and steps zoom levels within bounds with precision', () => {
    expect(clampLightboxZoom(0.1)).toBe(LIGHTBOX_MIN_ZOOM);
    expect(clampLightboxZoom(5)).toBe(LIGHTBOX_MAX_ZOOM);
    expect(clampLightboxZoom(Number.NaN)).toBe(1);
    expect(stepLightboxZoom(1, 1)).toBe(1.25);
    expect(stepLightboxZoom(1, -1)).toBe(0.75);
    expect(stepLightboxZoom(0.5, -1)).toBe(0.5);
    expect(stepLightboxZoom(3, 1)).toBe(3);
  });

  it('resolves navigation state across first, middle, last, and missing paths', () => {
    expect(resolveLightboxNav(sampleList, '/ws/a.png')).toEqual({
      curIdx: 0, hasPrev: false, hasNext: true, prevPath: null, nextPath: '/ws/b.webp', displayName: 'a.png',
    });
    expect(resolveLightboxNav(sampleList, '/ws/b.webp')).toEqual({
      curIdx: 1, hasPrev: true, hasNext: true, prevPath: '/ws/a.png', nextPath: '/ws/c.jpg', displayName: 'b.webp',
    });
    expect(resolveLightboxNav(sampleList, '/ws/c.jpg')).toEqual({
      curIdx: 2, hasPrev: true, hasNext: false, prevPath: '/ws/b.webp', nextPath: null, displayName: 'c.jpg',
    });
    expect(resolveLightboxNav(sampleList, '/ws/other/shot.PNG', 'Custom.PNG')).toEqual({
      curIdx: -1, hasPrev: false, hasNext: false, prevPath: null, nextPath: null, displayName: 'Custom.PNG',
    });
    expect(resolveLightboxNav([], '')).toMatchObject({ curIdx: -1, displayName: 'Image' });
  });

  it('dispatches keyboard shortcuts and ignores out-of-bounds navigation or unknown keys', () => {
    const first = resolveLightboxNav(sampleList, '/ws/a.png');
    const middle = resolveLightboxNav(sampleList, '/ws/b.webp');
    const last = resolveLightboxNav(sampleList, '/ws/c.jpg');

    expect(resolveLightboxKeyAction('Escape', middle)).toEqual({ type: 'close' });
    expect(resolveLightboxKeyAction('ArrowLeft', first)).toBeNull();
    expect(resolveLightboxKeyAction('ArrowLeft', middle)).toEqual({ type: 'select', path: '/ws/a.png' });
    expect(resolveLightboxKeyAction('ArrowRight', middle)).toEqual({ type: 'select', path: '/ws/c.jpg' });
    expect(resolveLightboxKeyAction('ArrowRight', last)).toBeNull();
    expect(resolveLightboxKeyAction('+', middle)).toEqual({ type: 'zoom_in' });
    expect(resolveLightboxKeyAction('=', middle)).toEqual({ type: 'zoom_in' });
    expect(resolveLightboxKeyAction('-', middle)).toEqual({ type: 'zoom_out' });
    expect(resolveLightboxKeyAction('0', middle)).toEqual({ type: 'zoom_reset' });
    expect(resolveLightboxKeyAction('a', middle)).toBeNull();
  });

  it('builds cite file payload with normalized extension and size fallback', () => {
    expect(buildLightboxCiteFile({ path: '/ws/a.PNG', displayName: 'a.PNG', cachedSize: 4096, listSize: 1024 })).toEqual({
      path: '/ws/a.PNG', name: 'a.PNG', ext: 'png', size: 4096, isImage: true,
    });
    expect(buildLightboxCiteFile({ path: '/ws/shot', displayName: '', listSize: 512 })).toEqual({
      path: '/ws/shot', name: '', ext: undefined, size: 512, isImage: true,
    });
  });
});
