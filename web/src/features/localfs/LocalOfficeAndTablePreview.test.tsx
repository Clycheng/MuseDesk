import { FileText } from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import { CSV_PREVIEW_MAX_ROWS, type OfficeDocInfo } from '@/lib/workspaceFiles';
import { emptyLocalFileViewer } from '@/stores/slices/types';
import { HTML_PREVIEW_SANDBOX } from './localFsHelpers';
import { LocalFilePreviewBody } from './LocalFilePreviewBody';
import { LocalDelimitedTablePreview, LocalOfficePreviewCard } from './LocalOfficeAndTablePreview';

const OFFICE_INFO: OfficeDocInfo = { kind: 'word', badgeZh: 'Word 文档', badgeEn: 'Word Document', extLabel: 'DOCX' };

describe('LocalOfficeAndTablePreview & HTML sandbox (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('renders office card in loading, downloadable, and non-citable states with required data-testids', () => {
    const loadingHtml = renderToStaticMarkup(
      <LocalOfficePreviewCard
        viewer={{ ...emptyLocalFileViewer, open: true, loading: true, progress: 42, path: '/ws/spec.docx', name: 'spec.docx', size: 2048 }}
        officeInfo={OFFICE_INFO}
        headerBoxClass="bg-sky-500/15"
        HeaderIcon={FileText}
        isRealLocalPath
        canCite={false}
        hasCiteHandler
        onCiteCurrent={vi.fn()}
      />,
    );
    expect(loadingHtml).toContain('data-testid="office-doc-info-card"');
    expect(loadingHtml).toContain('data-testid="office-card-download-loading"');
    expect(loadingHtml).toContain('准备下载… 42%');
    expect(loadingHtml).toContain('data-testid="office-card-cite-btn"');
    expect(loadingHtml).toContain('请先选择一个对话后再引用');

    const readyHtml = renderToStaticMarkup(
      <LocalOfficePreviewCard
        viewer={{ ...emptyLocalFileViewer, open: true, loading: false, path: '/ws/spec.docx', name: 'spec.docx', dataUrl: 'blob:test' }}
        officeInfo={OFFICE_INFO}
        headerBoxClass="bg-sky-500/15"
        HeaderIcon={FileText}
        isRealLocalPath
        canCite
        hasCiteHandler
        onCiteCurrent={vi.fn()}
      />,
    );
    expect(readyHtml).toContain('data-testid="office-card-download-btn"');
    expect(readyHtml).toContain('下载到本地');
  });

  it('renders CSV truncation banner, empty table, and no-match search states cleanly', () => {
    const truncatedHtml = renderToStaticMarkup(
      <LocalDelimitedTablePreview
        parsedTable={{ headers: ['Name', 'Score'], rows: [['Alice', '99']], totalRows: 500, columnCount: 2 }}
        filteredTable={{ visibleRows: [['Alice', '99']], matchedCount: 500, truncated: true }}
        tableQuery=""
        onChangeTableQuery={vi.fn()}
      />,
    );
    expect(truncatedHtml).toContain('data-testid="csv-table-preview"');
    expect(truncatedHtml).toContain('data-testid="csv-truncation-banner"');
    expect(truncatedHtml).toContain(`前 ${CSV_PREVIEW_MAX_ROWS} 行`);

    const emptyHtml = renderToStaticMarkup(
      <LocalDelimitedTablePreview
        parsedTable={{ headers: [], rows: [], totalRows: 0, columnCount: 0 }}
        filteredTable={{ visibleRows: [], matchedCount: 0, truncated: false }}
        tableQuery=""
        onChangeTableQuery={vi.fn()}
      />,
    );
    expect(emptyHtml).toContain('表格内容为空');

    const noMatchHtml = renderToStaticMarkup(
      <LocalDelimitedTablePreview
        parsedTable={{ headers: ['Name'], rows: [['Alice']], totalRows: 1, columnCount: 1 }}
        filteredTable={{ visibleRows: [], matchedCount: 0, truncated: false }}
        tableQuery="zzz"
        onChangeTableQuery={vi.fn()}
      />,
    );
    expect(noMatchHtml).toContain('没有匹配的数据行');
  });

  it('preserves HTML_PREVIEW_SANDBOX on rendered HTML preview in LocalFilePreviewBody', () => {
    const html = renderToStaticMarkup(
      <LocalFilePreviewBody
        viewer={{ ...emptyLocalFileViewer, open: true, isText: true, path: '/ws/demo.html', name: 'demo.html', textContent: '<h1>Hi</h1>' }}
        showRendered isHTML isMarkdown={false} isPDF={false} isVideo={false} isAudio={false}
        delimitedKind={null} officeInfo={null} parsedTable={null} filteredTable={null}
        tableQuery="" onChangeTableQuery={vi.fn()} viewport="desktop" expanded={false} onExpandedChange={vi.fn()}
        headerBoxClass="" HeaderIcon={FileText} isRealLocalPath canCite hasCiteHandler={false} onCiteCurrent={vi.fn()}
      />,
    );
    expect(html).toContain(`sandbox="${HTML_PREVIEW_SANDBOX}"`);
    expect(html).toContain('srcDoc="&lt;h1&gt;Hi&lt;/h1&gt;"');
  });
});
