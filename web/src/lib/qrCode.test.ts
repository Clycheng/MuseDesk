import { describe, expect, it } from 'vitest';
import { isDirectImagePayload, renderQrImageSrc, sanitizeHttpUrl } from './qrCode';

describe('qrCode helper for WeChat ClawBot iLink QR rendering', () => {
  it('encodes Tencent iLink liteapp authorization URL into a crisp SVG QR data URI', async () => {
    const ilinkUrl =
      'https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=6a10ee2be3fdfbab06b837608f9abe8d&bot_type=3';
    expect(isDirectImagePayload(ilinkUrl)).toBe(false);

    const src = await renderQrImageSrc(ilinkUrl);
    expect(src.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const decoded = decodeURIComponent(src.slice('data:image/svg+xml;charset=utf-8,'.length));
    expect(decoded).toContain('<svg');
    expect(decoded).toContain('<path');
  });

  it('passes through safe raster data URIs and explicit image URLs without re-encoding', async () => {
    const pngDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
    expect(isDirectImagePayload(pngDataUri)).toBe(true);
    expect(await renderQrImageSrc(pngDataUri)).toBe(pngDataUri);

    const pngUrl = 'https://example.com/assets/clawbot-qr.png?v=1';
    expect(isDirectImagePayload(pngUrl)).toBe(true);
    expect(await renderQrImageSrc(pngUrl)).toBe(pngUrl);
  });

  it('rejects non-http(s) URLs in sanitizeHttpUrl to prevent XSS in fallback links', () => {
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeHttpUrl('   ')).toBeNull();
    expect(sanitizeHttpUrl('https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=abc')).toBe(
      'https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=abc',
    );
  });

  it('throws on empty QR payload', async () => {
    await expect(renderQrImageSrc('   ')).rejects.toThrow('QR payload is empty');
  });
});
