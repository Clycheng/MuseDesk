import { useCallback, useEffect, useRef, useState } from 'react';
import {
  desktopApi,
  type DesktopSettings,
  type GlobalShortcutStatus,
  type ServerHealthProbeResult,
  type ThemeMode,
} from './api';
import { extractErrorMessage } from './validation';

function resolveEffectiveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') {
    return mode;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function useDesktopPreferences(
  settings: DesktopSettings | null,
  onSettingsPatch: (patch: Partial<DesktopSettings>) => void,
) {
  const [shortcutStatus, setShortcutStatus] = useState<GlobalShortcutStatus | null>(null);
  const [healthProbe, setHealthProbe] = useState<ServerHealthProbeResult | null>(null);
  const [probingHealth, setProbingHealth] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const themeMode: ThemeMode = settings?.themeMode ?? 'system';

  // Apply light/dark data-theme attribute and react to OS preference when in 'system' mode.
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolveEffectiveTheme(themeMode);
    };
    apply();

    if (themeMode !== 'system' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => apply();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, [themeMode]);

  const probeHealth = useCallback(async (serverUrl?: string) => {
    setProbingHealth(true);
    setProbeError(null);
    try {
      const res = await desktopApi.probeServerHealth(serverUrl);
      if (mountedRef.current && res) {
        setHealthProbe(res);
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setProbeError(extractErrorMessage(err));
      }
    } finally {
      if (mountedRef.current) {
        setProbingHealth(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void desktopApi
      .getShortcutStatus()
      .then((res) => {
        if (mountedRef.current && res) setShortcutStatus(res);
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Probe server health automatically once serverUrl is loaded or updated.
  const serverUrl = settings?.serverUrl ?? null;
  useEffect(() => {
    if (!serverUrl) return;
    void probeHealth(serverUrl);
  }, [serverUrl, probeHealth]);

  const handleSetThemeMode = useCallback(
    async (nextMode: ThemeMode) => {
      const saved = await desktopApi.setThemeMode(nextMode);
      const effective = saved ?? nextMode;
      if (mountedRef.current) {
        onSettingsPatch({ themeMode: effective });
      }
    },
    [onSettingsPatch],
  );

  const handleToggleShortcut = useCallback(
    async (enabled: boolean) => {
      const next = await desktopApi.setGlobalShortcut(enabled);
      if (mountedRef.current && next) {
        setShortcutStatus(next);
        onSettingsPatch({ globalShortcutEnabled: next.enabled });
      }
    },
    [onSettingsPatch],
  );

  return {
    themeMode,
    shortcutStatus,
    healthProbe,
    probingHealth,
    probeError,
    probeHealth,
    handleSetThemeMode,
    handleToggleShortcut,
  };
}
