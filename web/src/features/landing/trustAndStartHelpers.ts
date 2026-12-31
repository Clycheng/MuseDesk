import type { SeoLocale } from '@/content/seoRegistry';
import { buildFallbackWindowsCommand, type InstallPlatform } from '@/lib/installPlatform';

export const DEFAULT_LANDING_ORIGIN = 'https://musedesk.cc';

export function resolveLandingIsZh(locale: SeoLocale | undefined, storeLocale: string): boolean {
  return (locale ?? (storeLocale === 'zh-CN' ? 'zh-CN' : 'en')) === 'zh-CN';
}

export function resolveLandingOrigin(rawOrigin?: string): string {
  const trimmed = (rawOrigin || '').trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return DEFAULT_LANDING_ORIGIN;
}

export function buildLandingInstallCommand(
  platform: InstallPlatform,
  origin: string,
  pairCode = 'YOUR_PAIR_CODE',
): string {
  if (platform === 'windows') {
    return buildFallbackWindowsCommand(origin, pairCode);
  }
  return `curl -fsSL ${origin}/install.sh | sh -s -- --pair ${pairCode}`;
}
