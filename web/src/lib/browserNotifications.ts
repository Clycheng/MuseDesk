import type { HostAttentionSummary, NotifyLevel } from '@musedesk/core';

export type FaviconBadgeMode = 'none' | 'unread' | 'urgent';
export type DesktopNotificationStatus = 'default' | 'granted' | 'denied' | 'unsupported';

let lastFaviconMode: FaviconBadgeMode | null = null;

function defaultTitle(lang: 'zh' | 'en'): string {
  return lang === 'zh' ? 'MuseDesk 工作台' : 'MuseDesk';
}

function buildBadgedFaviconDataUrl(): string {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128" fill="none">',
    '<defs>',
    '<linearGradient id="bg" x1="20" y1="6" x2="108" y2="122" gradientUnits="userSpaceOnUse">',
    '<stop offset="0%" stop-color="#19254A"/><stop offset="52%" stop-color="#0C1226"/><stop offset="100%" stop-color="#060812"/>',
    '</linearGradient>',
    '<linearGradient id="wl" x1="30" y1="40" x2="68" y2="94" gradientUnits="userSpaceOnUse">',
    '<stop offset="0%" stop-color="#67E8F9"/><stop offset="50%" stop-color="#0A84FF"/><stop offset="100%" stop-color="#1D4ED8"/>',
    '</linearGradient>',
    '<linearGradient id="wr" x1="58" y1="74" x2="100" y2="42" gradientUnits="userSpaceOnUse">',
    '<stop offset="0%" stop-color="#4F46E5"/><stop offset="52%" stop-color="#7C5CFF"/><stop offset="100%" stop-color="#C084FC"/>',
    '</linearGradient>',
    '<linearGradient id="sp" x1="64" y1="18" x2="64" y2="46" gradientUnits="userSpaceOnUse">',
    '<stop offset="0%" stop-color="#FFFBEB"/><stop offset="52%" stop-color="#FDE047"/><stop offset="100%" stop-color="#FF9500"/>',
    '</linearGradient>',
    '</defs>',
    '<rect x="4" y="4" width="120" height="120" rx="29" fill="url(#bg)"/>',
    '<rect x="5" y="5" width="118" height="118" rx="28" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="2"/>',
    '<path d="M64 75 L85.5 48.5 C89.3 43.8 97 46.5 97 52.5 L97 94" stroke="url(#wr)" stroke-width="16.5" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M31 94 L31 52.5 C31 46.5 38.7 43.8 42.5 48.5 L64 75" stroke="url(#wl)" stroke-width="16.5" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M64 18 C65.2 27.4 68.8 31 78.2 32.2 C68.8 33.4 65.2 37 64 46.4 C62.8 37 59.2 33.4 49.8 32.2 C59.2 31 62.8 27.4 64 18 Z" fill="url(#sp)"/>',
    '<circle cx="100" cy="28" r="24" fill="#d92d20" stroke="#FFFFFF" stroke-width="7"/>',
    '</svg>',
  ].join('');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

let cachedBadgedFaviconUrl: string | null = null;

function getBadgedFaviconUrl(): string {
  if (!cachedBadgedFaviconUrl) {
    cachedBadgedFaviconUrl = buildBadgedFaviconDataUrl();
  }
  return cachedBadgedFaviconUrl;
}

export function resolveFaviconMode(
  summary: HostAttentionSummary,
  notifyLevel: NotifyLevel,
): FaviconBadgeMode {
  if (notifyLevel === 'mute') return 'none';
  if (summary.tier1Total > 0) return 'urgent';
  if (notifyLevel === 'important') {
    return summary.replyNeededCount > 0 ? 'unread' : 'none';
  }
  if (notifyLevel === 'all' && (summary.replyNeededCount > 0 || summary.unreadTotal > 0)) {
    return 'unread';
  }
  return 'none';
}

export function syncDocumentTitle(
  summary: HostAttentionSummary,
  notifyLevel: NotifyLevel,
  lang: 'zh' | 'en',
): void {
  if (typeof document === 'undefined') return;
  if (notifyLevel === 'mute') {
    document.title = defaultTitle(lang);
    return;
  }
  if (summary.tier1Total > 0) {
    document.title =
      lang === 'zh'
        ? `[待处理] (${summary.tier1Total}) MuseDesk`
        : `[Action] (${summary.tier1Total}) MuseDesk`;
    return;
  }
  if (notifyLevel === 'important' && summary.replyNeededCount > 0) {
    document.title =
      lang === 'zh'
        ? `[待回复] (${summary.replyNeededCount}) MuseDesk`
        : `[Reply] (${summary.replyNeededCount}) MuseDesk`;
    return;
  }
  if (notifyLevel === 'all' && summary.unreadTotal > 0) {
    document.title =
      lang === 'zh'
        ? `(${summary.unreadTotal}) MuseDesk 工作台`
        : `(${summary.unreadTotal}) MuseDesk`;
    return;
  }
  document.title = defaultTitle(lang);
}

export function resetDocumentTitle(lang: 'zh' | 'en'): void {
  if (typeof document === 'undefined') return;
  document.title = defaultTitle(lang);
}

export function syncDocumentFavicon(mode: FaviconBadgeMode): void {
  if (typeof document === 'undefined') return;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (lastFaviconMode === mode && link?.getAttribute('data-favicon-badge') === mode) {
    return;
  }
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    document.head?.appendChild(link);
  }
  link.href = mode === 'none' ? '/favicon.svg?v=2' : getBadgedFaviconUrl();
  link.setAttribute('data-favicon-badge', mode);
  lastFaviconMode = mode;
}

export function syncAppBadge(
  summary: HostAttentionSummary,
  notifyLevel: NotifyLevel,
): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (contents?: number) => Promise<void> | void;
    clearAppBadge?: () => Promise<void> | void;
  };
  const badgeCount =
    notifyLevel === 'mute'
      ? 0
      : notifyLevel === 'important'
        ? summary.tier1Total + summary.replyNeededCount
        : summary.aggregateBadgeCount;

  try {
    if (badgeCount <= 0) {
      const res = nav.clearAppBadge?.();
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch(() => {});
      }
      return;
    }
    const res = nav.setAppBadge?.(badgeCount);
    if (res && typeof (res as Promise<void>).catch === 'function') {
      (res as Promise<void>).catch(() => {});
    }
  } catch {
    // Gracefully ignore unsupported or blocked Badging API calls
  }
}

export function getDesktopNotificationStatus(): DesktopNotificationStatus {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  const perm = Notification.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'unsupported';
}

/**
 * Requests browser Notification permission.
 * MUST ONLY be invoked from an explicit user click gesture (never on page load).
 */
export async function requestDesktopNotificationPermission(): Promise<DesktopNotificationStatus> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted' || result === 'denied' || result === 'default') {
      return result;
    }
    return getDesktopNotificationStatus();
  } catch {
    return getDesktopNotificationStatus();
  }
}

export function showDesktopNotification(
  payload: { title: string; body: string; tag: string },
  onClick?: () => void,
): Notification | null {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return null;
  }
  if (Notification.permission !== 'granted') {
    return null;
  }
  try {
    const notification = new Notification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      icon: '/favicon.svg?v=2',
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus errors
      }
      try {
        notification.close();
      } catch {
        // ignore close errors
      }
      onClick?.();
    };
    return notification;
  } catch {
    return null;
  }
}
