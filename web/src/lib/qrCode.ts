import QRCode from 'qrcode';

const SAFE_RASTER_DATA_URI_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const DIRECT_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;

/**
 * Returns a normalized http/https URL safe for external anchor hrefs, or null otherwise.
 */
export function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Checks whether the payload is already a direct raster image URL or safe raster data URI.
 * Note: Tencent iLink returns a web URL such as https://liteapp.weixin.qq.com/q/... which
 * MUST be encoded into a QR image rather than placed directly in <img src>.
 */
export function isDirectImagePayload(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (SAFE_RASTER_DATA_URI_RE.test(trimmed)) return true;
  const safeUrl = sanitizeHttpUrl(trimmed);
  if (!safeUrl) return false;
  try {
    const parsed = new URL(safeUrl);
    return DIRECT_IMAGE_EXT_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Renders an arbitrary QR payload (such as Tencent iLink's liteapp authorization URL) into a
 * crisp, canvas-free SVG data URI suitable for <img src>. Safe raster image payloads are
 * returned as-is.
 */
export async function renderQrImageSrc(payload: string): Promise<string> {
  const trimmed = payload.trim();
  if (!trimmed) {
    throw new Error('QR payload is empty');
  }
  if (isDirectImagePayload(trimmed)) {
    return trimmed;
  }
  const svg = await QRCode.toString(trimmed, {
    type: 'svg',
    width: 224,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
