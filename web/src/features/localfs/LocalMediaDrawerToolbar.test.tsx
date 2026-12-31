import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import { MAX_UPLOAD_FILE_BYTES } from '@/lib/workspaceFiles';
import {
  CHUNKED_UPLOAD_THRESHOLD_BYTES,
  LocalMediaDrawerToolbar,
  validateLocalUploadFile,
} from './LocalMediaDrawerToolbar';

const pickZh = (zh: string) => zh;

describe('LocalMediaDrawerToolbar & validateLocalUploadFile (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('validates 0 B, >25 MiB, <=4 MiB single-frame, and >4 MiB chunked uploads', () => {
    expect(validateLocalUploadFile({ name: 'empty.txt', size: 0 }, pickZh)).toEqual({
      ok: false,
      error: '「empty.txt」是空文件（0 B），已跳过',
    });
    expect(validateLocalUploadFile({ name: 'huge.zip', size: MAX_UPLOAD_FILE_BYTES + 1 }, pickZh)).toEqual({
      ok: false,
      error: '「huge.zip」超过 25 MiB 上限，无法直传',
    });
    expect(validateLocalUploadFile({ name: 'small.png', size: CHUNKED_UPLOAD_THRESHOLD_BYTES }, pickZh)).toEqual({
      ok: true,
      chunked: false,
    });
    expect(validateLocalUploadFile({ name: 'video.mp4', size: CHUNKED_UPLOAD_THRESHOLD_BYTES + 1 }, pickZh)).toEqual({
      ok: true,
      chunked: true,
    });
  });

  it('renders simple breadcrumbs without geek inputs in simple mode, and renders geek controls with disabled upload button when canUploadHere=false', () => {
    const baseProps = {
      hostName: 'MacBook Pro',
      hostOnline: true,
      path: '/ws/docs',
      parentPath: '/ws',
      workspacePath: '/ws',
      loading: false,
      hasUploadHandler: true,
      visibleShortcuts: [
        { label: 'Workspace', path: '/ws', kind: 'workspace' as const },
        { label: 'Home', path: '/Users/dev', kind: 'home' as const },
      ],
      simpleBreadcrumbs: {
        canGoUp: true,
        matchedRootPath: '/ws',
        items: [
          { label: '工作区', path: '/ws', collapsed: false },
          { label: 'docs', path: '/ws/docs', collapsed: false },
        ],
      },
      pathInput: '/ws/docs',
      onPathInputChange: vi.fn(),
      query: '',
      onQueryChange: vi.fn(),
      filterMode: 'all' as const,
      onFilterModeChange: vi.fn(),
      showHidden: false,
      effectiveShowHidden: false,
      onToggleHidden: vi.fn(),
      onNavigate: vi.fn(),
      onTriggerUpload: vi.fn(),
      onClose: vi.fn(),
    };

    const simpleHtml = renderToStaticMarkup(
      <LocalMediaDrawerToolbar
        {...baseProps}
        isSimple
        canUploadHere
        visibleShortcuts={baseProps.visibleShortcuts.filter((s) => s.kind !== 'home')}
      />,
    );
    expect(simpleHtml).toContain('data-testid="simple-breadcrumbs-bar"');
    expect(simpleHtml).toContain('data-testid="files-filter-bar"');
    expect(simpleHtml).not.toContain('data-testid="geek-path-input"');
    expect(simpleHtml).not.toContain('data-testid="geek-hidden-toggle"');
    expect(simpleHtml).not.toContain('data-shortcut-kind="home"');

    const geekHtml = renderToStaticMarkup(
      <LocalMediaDrawerToolbar {...baseProps} isSimple={false} hostOnline={false} canUploadHere={false} />,
    );
    expect(geekHtml).toContain('data-testid="geek-path-input"');
    expect(geekHtml).toContain('data-testid="geek-hidden-toggle"');
    expect(geekHtml).toContain('data-testid="workspace-files-upload-btn"');
    expect(geekHtml).toContain('disabled=""');
    expect(geekHtml).toContain('data-shortcut-kind="home"');
  });
});
