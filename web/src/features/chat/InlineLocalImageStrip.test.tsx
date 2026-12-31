import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { extractMarkdownLocalImages, InlineLocalImageStrip } from './InlineLocalImageStrip';

vi.mock('@/lib/i18n', () => ({ useT: () => ({ pick: (zh: string) => zh }) }));

function collectButtons(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectButtons(child, out);
    return out;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (node.type === 'button') out.push(node as ReactElement<Record<string, unknown>>);
    if (props.children !== undefined) collectButtons(props.children as ReactNode, out);
  }
  return out;
}

describe('extractMarkdownLocalImages & InlineLocalImageStrip (pure Node)', () => {
  it('decodes Chinese/space file:// URLs, deduplicates, ignores non-images, and caps at 12', () => {
    const text = [
      '源码 [app.ts](file:///Users/dev/app.ts) 与文档 [spec.md](file:///Users/dev/spec.md)',
      '中文截图 [截图](file:///Users/dev/%E6%88%AA%E5%9B%BE%201.png#L1)',
      '重复链接 ![重复](file:///Users/dev/%E6%88%AA%E5%9B%BE%201.png?v=2)',
      ...Array.from({ length: 14 }, (_, i) => `[img-${i}](file:///Users/dev/shot_${i}.webp)`),
    ].join('\n');

    const extracted = extractMarkdownLocalImages(text);
    expect(extracted).toHaveLength(12);
    expect(extracted[0]).toEqual({ path: '/Users/dev/截图 1.png', name: '截图 1.png' });
    expect(extracted[1]).toEqual({ path: '/Users/dev/shot_0.webp', name: 'shot_0.webp' });
    expect(extracted.some((x) => x.path.endsWith('.ts') || x.path.endsWith('.md'))).toBe(false);
  });

  it('renders cached thumbnails and uncached clickable cards via SSR without auto-fetching', () => {
    const onOpenLocalImage = vi.fn();
    const text = [
      '[首页截图](file:///Users/dev/home.png)',
      '[详情截图](file:///Users/dev/%E8%AF%A6%E6%83%85.jpg)',
    ].join('\n');

    const html = renderToStaticMarkup(
      <InlineLocalImageStrip
        text={text}
        localImageCache={{
          '/Users/dev/home.png': { dataUrl: 'data:image/png;base64,CACHED_HOME', name: 'home.png', size: 1200, mimeType: 'image/png' },
        }}
        onOpenLocalImage={onOpenLocalImage}
      />,
    );

    expect(onOpenLocalImage).not.toHaveBeenCalled();
    expect(html).toContain('data-testid="inline-local-image-strip"');
    expect(html).toContain('src="data:image/png;base64,CACHED_HOME"');
    expect(html).toContain('详情.jpg');
    expect(html).toContain('点击查看截图');
  });

  it('returns null for text without file:// images and passes full gallery on card click', () => {
    expect(
      renderToStaticMarkup(<InlineLocalImageStrip text="纯文本 [doc.md](file:///tmp/doc.md)" onOpenLocalImage={vi.fn()} />),
    ).toBe('');

    const onOpenLocalImage = vi.fn();
    const tree = InlineLocalImageStrip({
      text: '[A](file:///tmp/a.png)\n[B](file:///tmp/b.gif)',
      localImageCache: {},
      onOpenLocalImage,
    });
    const buttons = collectButtons(tree);
    expect(buttons).toHaveLength(2);
    (buttons[1].props.onClick as () => void)();
    expect(onOpenLocalImage).toHaveBeenCalledWith('/tmp/b.gif', [
      { path: '/tmp/a.png', name: 'a.png' },
      { path: '/tmp/b.gif', name: 'b.gif' },
    ]);
  });
});
