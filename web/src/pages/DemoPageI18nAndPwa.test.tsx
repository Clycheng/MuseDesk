import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { DemoPage } from './DemoPage';
import { listDemoScenarios } from './demo/demoPlaybackLogic';
import { getDemoScenarioSeed } from './demoScenarioData';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const CJK_RE = /[\u4e00-\u9fff]/;

function readPngDimensions(filePath: string): { isPng: boolean; width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const isPng =
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;
  return {
    isPng,
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 7W: /demo EN zero-CJK, mobile viewport/IME, and iPhone Safari PWA assets', () => {
  it('guarantees zero CJK characters in all 6 English demo scenarios and default EN DemoPage HTML', () => {
    const enEngineering = getDemoScenarioSeed('engineering', false);
    const enBusiness = getDemoScenarioSeed('business', false);
    expect(JSON.stringify(enEngineering)).not.toMatch(CJK_RE);
    expect(JSON.stringify(enBusiness)).not.toMatch(CJK_RE);
    for (const sc of listDemoScenarios(false)) {
      expect(JSON.stringify(sc)).not.toMatch(CJK_RE);
    }

    useI18nStore.setState({ locale: 'en' });
    const enHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/demo']}>
        <DemoPage />
      </MemoryRouter>,
    );
    expect(enHtml).toContain('data-testid="demo-page"');
    expect(enHtml).toContain('data-scenario="fullstack"');
    expect(enHtml).toContain('Engineering Delivery Squad');
    expect(enHtml).toContain('100% Free');
    expect(enHtml).toContain('h-[var(--app-vh,100dvh)]');
    expect(enHtml).toContain('text-[16px]');
    expect(enHtml).toContain('safe-pb');
    expect(enHtml).toContain('hidden shrink-0 md:block');
    expect(enHtml).toContain('shrink-0 border-t');
    expect(enHtml).not.toContain('pb-36');
    expect(enHtml).toContain('Back to MuseDesk');
    expect(enHtml).not.toMatch(CJK_RE);
  });

  it('defaults Chinese /demo to the 6-scenario fullstack delivery loop with pure-free local CTA', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const zhHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/demo']}>
        <DemoPage />
      </MemoryRouter>,
    );
    expect(zhHtml).toContain('data-scenario="fullstack"');
    expect(zhHtml).toContain('全栈研发自动交付闭环');
    expect(zhHtml).toContain('商业决策与内容交付组');
    expect(zhHtml).toContain('采纳修改并定稿');
    expect(zhHtml).toContain('纯免费 · 接入我的电脑');
    expect(zhHtml).toContain('href="/zh"');
  });

  it('ships valid PNG PWA icons (180/192/512), English manifest, apple-touch-icon PNG link, and SW v4 /app-only cache guard', () => {
    const publicDir = path.resolve(__dirname, '../../public');
    const webDir = path.resolve(__dirname, '../..');

    expect(readPngDimensions(path.join(publicDir, 'apple-touch-icon.png'))).toEqual({ isPng: true, width: 180, height: 180 });
    expect(readPngDimensions(path.join(publicDir, 'icon-192.png'))).toEqual({ isPng: true, width: 192, height: 192 });
    expect(readPngDimensions(path.join(publicDir, 'icon-512.png'))).toEqual({ isPng: true, width: 512, height: 512 });

    const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
    expect(indexHtml).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />');
    expect(indexHtml).not.toContain('<link rel="apple-touch-icon" href="/logo.svg" />');

    const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8')) as {
      name: string;
      short_name: string;
      description: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
    };
    expect(manifest.name).toBe('MuseDesk — Local AI Workspace');
    expect(manifest.short_name).toBe('MuseDesk');
    expect(manifest.description).not.toMatch(CJK_RE);
    expect(manifest.theme_color).toBe('#0055E5');
    expect(manifest.icons.some((i) => i.src === '/icon-192.png' && i.type === 'image/png')).toBe(true);
    expect(manifest.icons.some((i) => i.src === '/icon-512.png' && i.type === 'image/png')).toBe(true);

    const swJs = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    expect(swJs).toContain("const CACHE_NAME = 'musedesk-shell-v4'");
    expect(swJs).toContain("'/apple-touch-icon.png'");
    expect(swJs).toContain("'/icon-192.png'");
    expect(swJs).toContain("'/icon-512.png'");
    expect(swJs).toContain("url.pathname === '/app' || url.pathname.startsWith('/app/')");
  });
});
