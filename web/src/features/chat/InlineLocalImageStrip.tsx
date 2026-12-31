import { Eye, Image as ImageIcon, ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { LocalImageCacheItem } from '@/stores/slices/types';

export interface InlineLocalImageItem {
  path: string;
  name: string;
}

export interface InlineLocalImageStripProps {
  text: string;
  localImageCache?: Record<string, LocalImageCacheItem>;
  onOpenLocalImage: (path: string, gallery?: InlineLocalImageItem[]) => void;
}

const MAX_INLINE_LOCAL_IMAGES = 12;
const MARKDOWN_FILE_LINK_RE = /!?\[([^\]]*)\]\((file:\/\/[^)\s]+)\)/gi;
const LOCAL_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;

function decodeSafePath(rawUrl: string): string {
  const withoutFrag = rawUrl.replace(/[?#].*$/, '');
  const stripped = withoutFrag.replace(/^file:\/\/(?:localhost)?/i, '');
  try {
    return decodeURIComponent(stripped);
  } catch {
    return stripped;
  }
}

/**
 * Extracts unique local `file://` image references from Agent Markdown text.
 * Supports URL-decoded Chinese/spaced filenames, ignores non-image links, and caps at 12.
 */
export function extractMarkdownLocalImages(text: string): InlineLocalImageItem[] {
  if (!text) return [];
  const items: InlineLocalImageItem[] = [];
  const seen = new Set<string>();
  const re = new RegExp(MARKDOWN_FILE_LINK_RE.source, 'gi');
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    const label = (match[1] || '').trim();
    const cleanPath = decodeSafePath(match[2] || '').trim();
    if (!cleanPath || cleanPath.includes('\0') || !LOCAL_IMAGE_EXT_RE.test(cleanPath)) continue;
    if (seen.has(cleanPath)) continue;
    seen.add(cleanPath);
    const name = cleanPath.split(/[\\/]/).pop() || label || 'image.png';
    items.push({ path: cleanPath, name });
    if (items.length >= MAX_INLINE_LOCAL_IMAGES) break;
  }
  return items;
}

/**
 * Compact mobile-friendly strip of `file://` screenshots referenced in Agent messages.
 * Never auto-fetches uncached local images; shows cached thumbnails immediately and
 * routes taps straight into LocalImageLightbox with full multi-image gallery navigation.
 */
export function InlineLocalImageStrip({
  text,
  localImageCache = {},
  onOpenLocalImage,
}: InlineLocalImageStripProps) {
  const { pick } = useT();
  const items = extractMarkdownLocalImages(text);
  if (items.length === 0) return null;

  return (
    <div
      data-testid="inline-local-image-strip"
      className={
        items.length === 1
          ? 'mt-1.5 grid w-full max-w-[280px] grid-cols-1 gap-2'
          : 'mt-1.5 grid w-full max-w-[440px] grid-cols-2 gap-2 sm:grid-cols-3'
      }
    >
      {items.map((item) => {
        const cached = localImageCache[item.path];
        const thumbUrl = cached?.dataUrl;

        if (thumbUrl) {
          return (
            <button
              key={item.path}
              type="button"
              data-testid="inline-local-image-card"
              onClick={() => onOpenLocalImage(item.path, items)}
              title={item.name}
              className="group relative aspect-[4/3] overflow-hidden rounded-2xl bg-[var(--surface-solid)] text-left shadow-xs ring-1 ring-black/10 transition hover:ring-[var(--accent)]/55 active:scale-[0.98] dark:ring-white/12"
            >
              <img
                src={thumbUrl}
                alt={item.name}
                loading="lazy"
                className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
              />
              <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/65 via-black/25 to-transparent px-2 pt-4 pb-1.5 text-[10.5px] font-medium text-white">
                {item.name}
              </span>
            </button>
          );
        }

        return (
          <button
            key={item.path}
            type="button"
            data-testid="inline-local-image-card"
            onClick={() => onOpenLocalImage(item.path, items)}
            title={item.name}
            className="group flex min-w-0 items-center gap-2 rounded-2xl bg-[var(--surface-solid)] px-2.5 py-2 text-left text-[var(--ink)] shadow-xs ring-1 ring-black/8 transition hover:ring-[var(--accent)]/45 active:scale-[0.98] dark:ring-white/10"
          >
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 transition group-hover:bg-sky-500/18 dark:text-sky-300">
              <ImageIcon size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11.5px] font-semibold">{item.name}</div>
              <div className="mt-0.5 flex items-center gap-1 text-[10.5px] text-[var(--ink-2)]">
                <ShieldCheck size={10} className="shrink-0 text-emerald-500" />
                <span className="truncate">{pick('点击查看截图', 'View screenshot')}</span>
              </div>
            </div>
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--fill-2)] text-[var(--ink-2)] transition group-hover:bg-[var(--accent-soft)] group-hover:text-[var(--accent)]">
              <Eye size={11.5} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
