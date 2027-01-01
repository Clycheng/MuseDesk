import { normalizeFileExt } from '@/lib/workspaceFiles';
import type { ReferencedLocalFile } from '@/types/musedesk';

export const LIGHTBOX_MIN_ZOOM = 0.5;
export const LIGHTBOX_MAX_ZOOM = 3;
export const LIGHTBOX_ZOOM_STEP = 0.25;

export interface LightboxListItem {
  path: string;
  name: string;
  size?: number;
}

export interface LightboxNavState {
  curIdx: number;
  hasPrev: boolean;
  hasNext: boolean;
  prevPath: string | null;
  nextPath: string | null;
  displayName: string;
}

export type LightboxKeyAction =
  | { type: 'close' }
  | { type: 'select'; path: string }
  | { type: 'zoom_in' }
  | { type: 'zoom_out' }
  | { type: 'zoom_reset' };

export function clampLightboxZoom(zoom: number): number {
  const safe = Number.isFinite(zoom) ? zoom : 1;
  return Math.max(LIGHTBOX_MIN_ZOOM, Math.min(LIGHTBOX_MAX_ZOOM, +safe.toFixed(2)));
}

export function stepLightboxZoom(zoom: number, deltaSteps: number): number {
  return clampLightboxZoom(zoom + deltaSteps * LIGHTBOX_ZOOM_STEP);
}

export function resolveLightboxNav(
  list: readonly LightboxListItem[],
  path: string,
  cachedName?: string,
): LightboxNavState {
  const curIdx = list.findIndex((x) => x.path === path);
  const hasPrev = curIdx > 0;
  const hasNext = curIdx >= 0 && curIdx < list.length - 1;
  return {
    curIdx,
    hasPrev,
    hasNext,
    prevPath: hasPrev ? list[curIdx - 1].path : null,
    nextPath: hasNext ? list[curIdx + 1].path : null,
    displayName: cachedName || list[curIdx]?.name || path.split('/').pop() || 'Image',
  };
}

export function resolveLightboxKeyAction(
  key: string,
  nav: Pick<LightboxNavState, 'hasPrev' | 'hasNext' | 'prevPath' | 'nextPath'>,
): LightboxKeyAction | null {
  if (key === 'Escape') return { type: 'close' };
  if (key === 'ArrowLeft' && nav.hasPrev && nav.prevPath) return { type: 'select', path: nav.prevPath };
  if (key === 'ArrowRight' && nav.hasNext && nav.nextPath) return { type: 'select', path: nav.nextPath };
  if (key === '+' || key === '=') return { type: 'zoom_in' };
  if (key === '-') return { type: 'zoom_out' };
  if (key === '0') return { type: 'zoom_reset' };
  return null;
}

export function buildLightboxCiteFile(args: {
  path: string;
  displayName: string;
  cachedSize?: number;
  listSize?: number;
}): ReferencedLocalFile {
  return {
    path: args.path,
    name: args.displayName,
    ext: normalizeFileExt(args.displayName) || undefined,
    size: args.cachedSize ?? args.listSize,
    isImage: true,
  };
}
