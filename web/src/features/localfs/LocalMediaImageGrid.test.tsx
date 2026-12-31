import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import type { LocalFSEntry } from '@/stores/useWorkspaceStore';
import { buildCitedLocalFile, LocalMediaImageGrid } from './LocalMediaImageGrid';

const IMG_LOADED: LocalFSEntry = {
  path: '/proj/shot-1.png',
  name: 'shot-1.png',
  ext: 'png',
  size: 24_576,
  isDir: false,
  isImage: true,
  modTimeMs: Date.now() - 60_000,
};

const IMG_BUSY: LocalFSEntry = {
  path: '/proj/shot-2.webp',
  name: 'shot-2.webp',
  ext: '',
  size: 12_288,
  isDir: false,
  isImage: true,
  modTimeMs: Date.now() - 120_000,
};

const IMG_IDLE: LocalFSEntry = {
  path: '/proj/shot-3.jpg',
  name: 'shot-3.jpg',
  ext: 'jpg',
  size: 8_192,
  isDir: false,
  isImage: true,
  modTimeMs: Date.now() - 180_000,
};

describe('LocalMediaImageGrid pure helper & SSR rendering', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('builds ReferencedLocalFile with explicit ext, filename fallback, and no-extension undefined', () => {
    expect(buildCitedLocalFile(IMG_LOADED, true)).toEqual({
      path: '/proj/shot-1.png', name: 'shot-1.png', ext: 'png', size: 24_576, isImage: true,
    });
    expect(buildCitedLocalFile({ path: '/proj/readme.MD', name: 'readme.MD', ext: '', size: 512 }, false)).toEqual({
      path: '/proj/readme.MD', name: 'readme.MD', ext: 'md', size: 512, isImage: false,
    });
    expect(buildCitedLocalFile({ path: '/proj/Makefile', name: 'dir/Makefile', ext: '', size: 200 }, false)).toEqual({
      path: '/proj/Makefile', name: 'dir/Makefile', ext: undefined, size: 200, isImage: false,
    });
  });

  it('renders loading, cached, idle states, recent highlight ring, and disabled cite button when canCite=false', () => {
    const html = renderToStaticMarkup(
      <LocalMediaImageGrid
        filteredImages={[IMG_LOADED, IMG_BUSY, IMG_IDLE]}
        galleryList={[IMG_LOADED, IMG_BUSY, IMG_IDLE].map((i) => ({ path: i.path, name: i.name, size: i.size }))}
        imageCache={{ [IMG_LOADED.path]: { name: IMG_LOADED.name, dataUrl: 'data:image/png;base64,AAAA', mimeType: 'image/png', size: 24_576 } }}
        imageLoading={{ [IMG_BUSY.path]: true }}
        recentSavedPaths={new Set([IMG_LOADED.path])}
        canCite={false}
        onOpenImage={() => {}}
        onCiteFile={() => {}}
      />,
    );

    expect(html).toContain('data-testid="workspace-image-card"');
    expect(html).toContain('data-testid="image-card-cite-btn" disabled=""');
    expect(html).toContain('点击查看原图');
    expect(html).toContain('本机实时直读中…');
    expect(html).toContain('点击实时加载预览');
    expect(html).toContain('ring-2 ring-emerald-500/60');
    expect(html).toContain('云端 0 存储');
  });
});
