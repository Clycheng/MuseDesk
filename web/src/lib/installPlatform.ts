export type InstallPlatform = 'unix' | 'windows';

export interface InstallNavigatorLike {
  userAgentData?: { platform?: string };
  platform?: string;
  userAgent?: string;
}

/**
 * Auto-detect default install platform from browser navigator metadata.
 * Priority: userAgentData.platform -> navigator.platform / navigator.userAgent.
 */
export function detectDefaultInstallPlatform(nav?: InstallNavigatorLike): InstallPlatform {
  const source: InstallNavigatorLike | undefined =
    nav ??
    (typeof navigator !== 'undefined'
      ? (navigator as Navigator & { userAgentData?: { platform?: string } })
      : undefined);
  if (!source) return 'unix';

  const uadPlatform = (source.userAgentData?.platform || '').trim();
  if (uadPlatform) {
    return /win/i.test(uadPlatform) ? 'windows' : 'unix';
  }
  const fallback = `${source.platform || ''} ${source.userAgent || ''}`;
  return /win/i.test(fallback) ? 'windows' : 'unix';
}

export function buildFallbackWindowsCommand(origin: string, code: string): string {
  const cleanOrigin = origin.trim().replace(/\/+$/, '') || 'https://musedesk.cc';
  return `& ([scriptblock]::Create((irm ${cleanOrigin}/install.ps1))) -Pair ${code}`;
}

export function resolveInstallCommand(
  platform: InstallPlatform,
  unixCmd: string,
  windowsCmd: string | undefined,
  origin: string,
  code: string,
): string {
  if (platform === 'unix') {
    return unixCmd;
  }
  const trimmed = (windowsCmd || '').trim();
  if (trimmed) {
    return trimmed;
  }
  return buildFallbackWindowsCommand(origin, code);
}

/**
 * Normalize a reported nodeVersion for read-only display.
 * - Empty/whitespace -> null (hide row gracefully for legacy nodes)
 * - Numeric semver with optional v/V prefix -> single lowercase "v" prefix (e.g. "0.5.9" / "V0.5.9" / "vv0.5.9" -> "v0.5.9")
 * - Non-numeric dev tags (e.g. "dev", "local") -> returned as-is
 */
export function formatNodeVersion(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[vV]*\d/.test(trimmed)) {
    return `v${trimmed.replace(/^[vV]+/, '')}`;
  }
  return trimmed;
}
