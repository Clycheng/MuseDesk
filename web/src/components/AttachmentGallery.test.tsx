import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageAttachment } from '@musedesk/core';
import { ImageLightbox } from '@/features/chat/ImageLightbox';
import { setSsrLocaleOverride } from '@/lib/i18n';
import { AttachmentGallery } from './AttachmentGallery';

describe('AttachmentGallery (pure Node SSR, zero auto-fetch)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));
  it('renders WeChat-style thumbnail grid for ready images and keeps uncached images click-to-stream without calling onRequestPreview', () => {
    const onRequestPreview = vi.fn();
    const onOpenLightbox = vi.fn();
    const attachments: MessageAttachment[] = [
      { id: 'att_1', name: 'shot1.png', mimeType: 'image/png', size: 2048, previewUrl: 'data:image/png;base64,AAA=' },
      { id: 'att_2', name: 'shot2.webp', mimeType: 'image/webp', size: 4096 },
      { id: 'att_3', name: 'history.jpg', mimeType: 'image/jpeg', size: 8192 },
      { id: 'att_4', name: 'report.pdf', mimeType: 'application/pdf', size: 12000 },
    ];

    const html = renderToStaticMarkup(
      <AttachmentGallery
        attachments={attachments}
        variant="agent"
        cache={{ att_2: 'data:image/webp;base64,BBB=' }}
        loadingIds={{}}
        onRequestPreview={onRequestPreview}
        onOpenLightbox={onOpenLightbox}
      />,
    );

    expect(onRequestPreview).not.toHaveBeenCalled();
    expect(onOpenLightbox).not.toHaveBeenCalled();
    expect(html).toContain('data-testid="attachment-image-grid"');
    expect(html).toContain('src="data:image/png;base64,AAA="');
    expect(html).toContain('src="data:image/webp;base64,BBB="');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('history.jpg');
    expect(html).toContain('点击从本机实时加载');
    expect(html).toContain('report.pdf');
  });

  it('does not render attachment-image-grid when no image preview or cache is ready', () => {
    const onRequestPreview = vi.fn();
    const attachments: MessageAttachment[] = [
      { id: 'att_hist', name: 'old.png', mimeType: 'image/png', size: 102400 },
    ];

    const html = renderToStaticMarkup(
      <AttachmentGallery
        attachments={attachments}
        variant="user"
        cache={{}}
        loadingIds={{}}
        onRequestPreview={onRequestPreview}
        onOpenLightbox={vi.fn()}
      />,
    );

    expect(onRequestPreview).not.toHaveBeenCalled();
    expect(html).not.toContain('data-testid="attachment-image-grid"');
    expect(html).not.toContain('<img');
    expect(html).toContain('点击从本机实时加载');
  });

  it('keeps ImageLightbox SSR-safe and backward compatible with optional gallery props', () => {
    const single = renderToStaticMarkup(<ImageLightbox url="data:image/png;base64,AAA=" onClose={vi.fn()} />);
    const multi = renderToStaticMarkup(
      <ImageLightbox
        url="data:image/png;base64,AAA="
        urls={['data:image/png;base64,AAA=', 'data:image/png;base64,BBB=']}
        activeIndex={1}
        onSelectIndex={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(single).toBe('');
    expect(multi).toBe('');
  });
});
