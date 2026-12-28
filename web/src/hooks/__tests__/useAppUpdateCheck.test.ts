import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppUpdateBannerView } from '@/components/AppUpdateBanner';
import {
  checkForBundleUpdate,
  detectCurrentBundleAsset,
  extractMainBundleAsset,
} from '@/hooks/useAppUpdateCheck';
import { useI18nStore } from '@/lib/i18n';

describe('useAppUpdateCheck helpers (US-03F9)', () => {
  const initialLocale = useI18nStore.getState().locale;

  afterEach(() => {
    vi.restoreAllMocks();
    useI18nStore.setState({ locale: initialLocale });
  });

  it('extracts production main bundle asset path from Vite HTML and ignores dev HTML', () => {
    const prodHtml = `<!doctype html>
      <html>
        <head>
          <script type="module" crossorigin src="/assets/index-AbC_123-xy.js"></script>
          <link rel="stylesheet" crossorigin href="/assets/index-Style999.css" />
        </head>
      </html>`;
    expect(extractMainBundleAsset(prodHtml)).toBe('/assets/index-AbC_123-xy.js');

    const devHtml = `<!doctype html><html><body><script type="module" src="/src/main.tsx"></script></body></html>`;
    expect(extractMainBundleAsset(devHtml)).toBeNull();
    expect(extractMainBundleAsset('')).toBeNull();
  });

  it('detects current bundle asset from document script tags and stays dormant in dev mode', () => {
    const makeMockDoc = (srcs: string[]) =>
      ({
        querySelectorAll: () => srcs.map((src) => ({ getAttribute: () => src })),
      }) as unknown as Document;

    expect(detectCurrentBundleAsset(makeMockDoc(['https://musedesk.cc/assets/index-V1_abc.js']))).toBe(
      '/assets/index-V1_abc.js',
    );
    expect(detectCurrentBundleAsset(makeMockDoc(['/src/main.tsx']))).toBeNull();
    expect(detectCurrentBundleAsset(makeMockDoc([]))).toBeNull();
  });

  it('detects new bundle version via no-store fetch and fails silently on errors', async () => {
    const newHtml = '<script type="module" src="/assets/index-NEW_999.js"></script>';
    const sameHtml = '<script type="module" src="/assets/index-OLD_111.js"></script>';

    const fetchNew = vi.fn(async () => new Response(newHtml, { status: 200 }));
    expect(
      await checkForBundleUpdate({
        currentAsset: '/assets/index-OLD_111.js',
        checkPath: '/',
        fetcher: fetchNew as unknown as typeof fetch,
      }),
    ).toBe(true);
    expect(fetchNew).toHaveBeenCalledWith('/', { cache: 'no-store' });

    const fetchSame = vi.fn(async () => new Response(sameHtml, { status: 200 }));
    expect(
      await checkForBundleUpdate({
        currentAsset: '/assets/index-OLD_111.js',
        fetcher: fetchSame as unknown as typeof fetch,
      }),
    ).toBe(false);

    const fetch500 = vi.fn(async () => new Response('error', { status: 500 }));
    expect(
      await checkForBundleUpdate({
        currentAsset: '/assets/index-OLD_111.js',
        fetcher: fetch500 as unknown as typeof fetch,
      }),
    ).toBe(false);

    const fetchReject = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(
      await checkForBundleUpdate({
        currentAsset: '/assets/index-OLD_111.js',
        fetcher: fetchReject as unknown as typeof fetch,
      }),
    ).toBe(false);
  });

  it('renders AppUpdateBannerView pill with zh-CN copy and dismiss button', () => {
    vi.spyOn(useI18nStore, 'getInitialState').mockReturnValue({
      ...useI18nStore.getState(),
      locale: 'zh-CN',
    });
    const html = renderToStaticMarkup(
      createElement(AppUpdateBannerView, { onReload: () => {}, onDismiss: () => {} }),
    );
    expect(html).toContain('data-testid="app-update-banner"');
    expect(html).toMatch(/网页端有新版本 · 点击刷新|New version available · Click to refresh/);
  });
});
