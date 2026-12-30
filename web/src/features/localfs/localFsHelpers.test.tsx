import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FileText } from 'lucide-react';
import {
  LocalFilePreviewModal,
  LocalImageLightbox,
  LocalMediaDrawer,
} from '@/components/LocalMediaDrawer';
import { filterDelimitedRows, parseDelimitedText } from '@/lib/workspaceFiles';
import type { LocalFSEntry, LocalFileViewerState } from '@/stores/useWorkspaceStore';
import { LocalFilePreviewBody } from './LocalFilePreviewBody';
import { LocalMediaFileGrid } from './LocalMediaFileGrid';
import { LocalMediaUploadBanners } from './LocalMediaUploadBanners';
import {
  classifyPreviewFile,
  filterLocalFSEntries,
  formatBytes,
  formatDateTime,
  formatRelTime,
  getFileVisualStyle,
  getShortcutLabel,
  HTML_PREVIEW_SANDBOX,
  isRealLocalFilePath,
} from './localFsHelpers';

const ENTRIES: LocalFSEntry[] = [
  { name: 'docs', path: '/ws/docs', isDir: true, isImage: false, size: 0, modTimeMs: Date.now() - 10_000, ext: '' },
  { name: 'report.csv', path: '/ws/report.csv', isDir: false, isImage: false, size: 2048, modTimeMs: Date.now() - 120_000, ext: 'csv' },
  { name: 'index.ts', path: '/ws/index.ts', isDir: false, isImage: false, size: 512, modTimeMs: Date.now() - 3_600_000, ext: 'ts' },
  { name: 'hero.png', path: '/ws/hero.png', isDir: false, isImage: true, size: 1_500_000, modTimeMs: Date.now() - 5_000, ext: 'png' },
];

describe('Wave 6L US-03L6 LocalMediaDrawer decomposition, helpers & sandbox safety (AC-1)', () => {
  it('preserves all 3 named exports from @/components/LocalMediaDrawer barrel', () => {
    expect(typeof LocalMediaDrawer).toBe('function');
    expect(typeof LocalImageLightbox).toBe('function');
    expect(typeof LocalFilePreviewModal).toBe('function');
  });

  it('formats sizes/dates, maps visual styles, checks local paths, and filters entries accurately', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB');

    const pickZh = (zh: string) => zh;
    expect(formatRelTime(Date.now() - 5_000, pickZh)).toBe('刚刚');
    expect(formatRelTime(Date.now() - 300_000, pickZh)).toBe('5m');
    expect(formatDateTime(0)).toBe('');
    expect(formatDateTime(new Date(2026, 11, 30, 9, 5).getTime())).toBe('2026/12/30 09:05');

    expect(getFileVisualStyle('spreadsheet').boxClass).toContain('emerald');
    expect(getFileVisualStyle('html').boxClass).toContain('sky');
    expect(getFileVisualStyle('pdf').boxClass).toContain('rose');

    expect(isRealLocalFilePath('/Users/demo/a.md')).toBe(true);
    expect(isRealLocalFilePath('C:\\work\\a.md')).toBe(true);
    expect(isRealLocalFilePath('inline-only')).toBe(false);

    expect(getShortcutLabel({ kind: 'workspace', label: 'Alpha', path: '/ws' }, true, true, pickZh)).toBe('工作区 · Alpha');
    expect(getShortcutLabel({ kind: 'workspace', label: 'Alpha', path: '/ws' }, false, true, pickZh)).toBe('项目 · Alpha');

    const all = filterLocalFSEntries(ENTRIES, '', 'all');
    expect(all.dirs.map((d) => d.name)).toEqual(['docs']);
    expect(all.files.map((f) => f.name)).toEqual(['report.csv', 'index.ts']);
    expect(all.images.map((i) => i.name)).toEqual(['hero.png']);
    expect(all.galleryList).toHaveLength(1);

    const docsOnly = filterLocalFSEntries(ENTRIES, '', 'docs');
    expect(docsOnly.files.map((f) => f.name)).toEqual(['report.csv']);
    expect(docsOnly.images).toHaveLength(0);

    const imagesOnly = filterLocalFSEntries(ENTRIES, 'hero', 'images');
    expect(imagesOnly.files).toHaveLength(0);
    expect(imagesOnly.images.map((i) => i.name)).toEqual(['hero.png']);
  });

  it('classifies preview files and renders HTML inside strict sandbox without allow-same-origin', () => {
    const htmlViewer: LocalFileViewerState = {
      open: true,
      path: '/ws/demo.html',
      name: 'demo.html',
      ext: 'html',
      mimeType: 'text/html',
      size: 120,
      isText: true,
      textContent: '<h1>Safe Demo</h1><script>console.log(1)</script>',
      dataUrl: '',
      loading: false,
      error: '',
    };

    const meta = classifyPreviewFile(htmlViewer);
    expect(meta.isHTML).toBe(true);
    expect(meta.canRender).toBe(true);
    expect(HTML_PREVIEW_SANDBOX).toBe('allow-scripts allow-forms');
    expect(HTML_PREVIEW_SANDBOX).not.toContain('allow-same-origin');

    const htmlOut = renderToStaticMarkup(
      <LocalFilePreviewBody
        viewer={htmlViewer}
        showRendered
        isHTML
        isMarkdown={false}
        isPDF={false}
        isVideo={false}
        isAudio={false}
        delimitedKind={null}
        officeInfo={null}
        parsedTable={null}
        filteredTable={null}
        tableQuery=""
        onChangeTableQuery={() => {}}
        viewport="desktop"
        expanded={false}
        onExpandedChange={() => {}}
        headerBoxClass=""
        HeaderIcon={FileText}
        isRealLocalPath
        canCite
        hasCiteHandler
        onCiteCurrent={() => {}}
      />,
    );
    expect(htmlOut).toContain('sandbox="allow-scripts allow-forms"');
    expect(htmlOut).not.toContain('allow-same-origin');
    expect(htmlOut.toLowerCase()).toContain('srcdoc=');
  });

  it('renders CSV table preview, file grid sections, and upload banners cleanly', () => {
    const csvText = 'Name,Price\nMuseDesk,Free\nOther,199';
    const parsed = parseDelimitedText(csvText, ',');
    const filtered = filterDelimitedRows(parsed.rows, '', 500);
    const csvHtml = renderToStaticMarkup(
      <LocalFilePreviewBody
        viewer={{
          open: true,
          path: '/ws/report.csv',
          name: 'report.csv',
          ext: 'csv',
          mimeType: 'text/csv',
          size: csvText.length,
          isText: true,
          textContent: csvText,
          dataUrl: '',
          loading: false,
          error: '',
        }}
        showRendered
        isHTML={false}
        isMarkdown={false}
        isPDF={false}
        isVideo={false}
        isAudio={false}
        delimitedKind="csv"
        officeInfo={null}
        parsedTable={parsed}
        filteredTable={filtered}
        tableQuery=""
        onChangeTableQuery={() => {}}
        viewport="desktop"
        expanded={false}
        onExpandedChange={() => {}}
        headerBoxClass=""
        HeaderIcon={FileText}
        isRealLocalPath
        canCite
        hasCiteHandler
        onCiteCurrent={() => {}}
      />,
    );
    expect(csvHtml).toContain('data-testid="csv-table-preview"');
    expect(csvHtml).toContain('MuseDesk');

    const gridHtml = renderToStaticMarkup(
      <LocalMediaFileGrid
        loading={false}
        error=""
        entriesCount={ENTRIES.length}
        filteredDirs={[ENTRIES[0]]}
        filteredFiles={[ENTRIES[1]]}
        filteredImages={[ENTRIES[3]]}
        galleryList={[{ path: ENTRIES[3].path, name: ENTRIES[3].name, size: ENTRIES[3].size }]}
        imageCache={{}}
        imageLoading={{}}
        recentSavedPaths={new Set()}
        canUploadHere
        hasUploadHandler
        canCite
        onTriggerUpload={() => {}}
        onResetFilters={() => {}}
        onOpenDir={() => {}}
        onOpenFile={() => {}}
        onOpenImage={() => {}}
        onCiteFile={() => {}}
      />,
    );
    expect(gridHtml).toContain('data-testid="workspace-file-row"');
    expect(gridHtml).toContain('data-testid="workspace-image-card"');
    expect(gridHtml).toContain('data-testid="file-row-cite-btn"');

    const bannersHtml = renderToStaticMarkup(
      <LocalMediaUploadBanners
        uploadProgress={{ index: 1, total: 2, fileName: 'a.pdf', pct: 45, chunked: true }}
        uploadSuccess={[{ savedName: 'b.md', savedPath: '/ws/b.md', renamed: true }]}
        uploadErrors={['too big']}
        dirError=""
        canCite
        onCiteFile={() => {}}
        onDismissSuccess={() => {}}
        onDismissErrors={() => {}}
      />,
    );
    expect(bannersHtml).toContain('data-testid="upload-progress-banner"');
    expect(bannersHtml).toContain('data-testid="upload-success-banner"');
    expect(bannersHtml).toContain('data-testid="upload-error-banner"');
  });
});
