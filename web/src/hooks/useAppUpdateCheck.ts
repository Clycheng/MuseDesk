import { useCallback, useEffect, useRef, useState } from 'react';

const SCRIPT_SRC_ASSET_RE = /<script\b[^>]*\bsrc=["'][^"']*(\/assets\/index-[A-Za-z0-9_-]+\.js)(?:[?#][^"']*)?["'][^>]*>/i;
const BUNDLE_ASSET_RE = /\/assets\/index-[A-Za-z0-9_-]+\.js(?=[?"'\s>#]|$)/;

export const DEFAULT_MIN_VISIBILITY_CHECK_MS = 60_000;
export const DEFAULT_POLL_INTERVAL_MS = 10 * 60_000;

export interface AppUpdateCheckOptions {
  checkPath?: string;
  minIntervalMs?: number;
  pollIntervalMs?: number;
}

export interface AppUpdateCheckState {
  hasUpdate: boolean;
  dismissed: boolean;
  dismiss: () => void;
  reload: () => void;
}

/**
 * Extracts the Vite production main bundle asset path (`/assets/index-<hash>.js`) from HTML.
 */
export function extractMainBundleAsset(html: string): string | null {
  if (!html) return null;
  const scriptMatch = SCRIPT_SRC_ASSET_RE.exec(html);
  if (scriptMatch?.[1]) return scriptMatch[1];
  const bareMatch = BUNDLE_ASSET_RE.exec(html);
  return bareMatch ? bareMatch[0] : null;
}

/**
 * Reads the currently loaded production main bundle script from the document, if present.
 * Returns `null` in dev mode (e.g. Vite `/src/main.tsx`) or SSR environments.
 */
export function detectCurrentBundleAsset(doc?: Document): string | null {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc) return null;
  const scripts = targetDoc.querySelectorAll('script[type="module"][src]');
  for (const script of scripts) {
    const src = script.getAttribute('src') || '';
    const match = BUNDLE_ASSET_RE.exec(src);
    if (match) return match[0];
  }
  return null;
}

export async function checkForBundleUpdate({
  currentAsset,
  checkPath = '/',
  fetcher = fetch,
}: {
  currentAsset: string;
  checkPath?: string;
  fetcher?: typeof fetch;
}): Promise<boolean> {
  if (!currentAsset) return false;
  try {
    const res = await fetcher(checkPath, { cache: 'no-store' });
    if (!res.ok) return false;
    const html = await res.text();
    const latestAsset = extractMainBundleAsset(html);
    return Boolean(latestAsset && latestAsset !== currentAsset);
  } catch {
    return false;
  }
}

export function useAppUpdateCheck(options: AppUpdateCheckOptions = {}): AppUpdateCheckState {
  const checkPath = options.checkPath ?? '/';
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_VISIBILITY_CHECK_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  const [hasUpdate, setHasUpdate] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const initialAssetRef = useRef<string | null>(null);
  const lastCheckedAtRef = useRef<number>(0);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (hasUpdate) return;

    const currentAsset = initialAssetRef.current ?? detectCurrentBundleAsset(document);
    initialAssetRef.current = currentAsset;
    if (!currentAsset) return;

    if (lastCheckedAtRef.current === 0) {
      lastCheckedAtRef.current = Date.now();
    }

    let cancelled = false;

    const runCheck = async (force: boolean) => {
      if (cancelled || inFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastCheckedAtRef.current < minIntervalMs) return;

      inFlightRef.current = true;
      lastCheckedAtRef.current = now;
      try {
        const updated = await checkForBundleUpdate({ currentAsset, checkPath });
        if (!cancelled && updated) {
          setHasUpdate(true);
        }
      } finally {
        inFlightRef.current = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void runCheck(false);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = window.setInterval(() => {
      void runCheck(true);
    }, pollIntervalMs);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(timer);
    };
  }, [checkPath, hasUpdate, minIntervalMs, pollIntervalMs]);

  const dismiss = useCallback(() => {
    setDismissed(true);
  }, []);

  const reload = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }, []);

  return { hasUpdate, dismissed, dismiss, reload };
}
