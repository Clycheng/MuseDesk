import { Check, Copy, FileCode2, FileText, Image as ImageIcon } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { resolveSafeWorkspaceDocLink, tokenizeMentions } from '@/components/markdownHelpers';
import { useT } from '@/lib/i18n';

const IMAGE_PATH_RE = /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)(?:$|[?#])/i;

export interface InlineContext {
  agentNames: string[];
  currentFilePath?: string;
  workspaceRoot?: string;
  onOpenLocalImage?: (localPath: string) => void;
  onOpenLocalFile?: (localPath: string) => void;
}

export function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const { pick } = useT();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, 1500);
  };

  return (
    <div className="my-2 overflow-hidden rounded-2xl bg-[#12141c] text-zinc-100 ring-1 ring-white/8">
      <div className="flex items-center justify-between border-b border-white/8 px-3.5 py-1.5 text-[11px] text-zinc-400">
        <span className="font-mono uppercase">{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/20"
        >
          {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
          {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
        </button>
      </div>
      <pre className="overflow-x-auto px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function renderMentions(text: string, agentNames: string[], keyPrefix: string): ReactNode {
  if (!text.includes('@')) return text;
  const tokens = tokenizeMentions(text, agentNames);
  if (tokens.length === 1 && tokens[0].kind === 'text') return text;

  return tokens.map((tok, idx) => {
    if (tok.kind === 'broadcast') {
      return (
        <span key={`${keyPrefix}-b-${idx}`} className="rounded-md bg-amber-500/15 px-1 py-0.5 font-semibold text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-300">
          {tok.value}
        </span>
      );
    }
    if (tok.kind === 'mention') {
      return (
        <span key={`${keyPrefix}-m-${idx}`} className="rounded-md bg-[var(--accent-soft)] px-1 py-0.5 font-semibold text-[var(--accent)]">
          {tok.value}
        </span>
      );
    }
    return <span key={`${keyPrefix}-t-${idx}`}>{tok.value}</span>;
  });
}

export function renderMarkdownLink(label: string, url: string, key: string, ctx: InlineContext): ReactNode {
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return (
      <a
        key={key}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-2 hover:decoration-[var(--accent)]"
      >
        {label}
      </a>
    );
  }

  if (url.startsWith('file://')) {
    const cleanPath = url.replace(/^file:\/\//, '');
    const isImg = IMAGE_PATH_RE.test(cleanPath);
    if (isImg && ctx.onOpenLocalImage) {
      return (
        <button
          key={key}
          type="button"
          onClick={() => ctx.onOpenLocalImage?.(cleanPath)}
          title={`点击从本机实时预览：${cleanPath}`}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-500/12 px-2 py-0.5 align-baseline font-mono text-[12.5px] font-semibold text-emerald-700 ring-1 ring-emerald-500/25 transition hover:bg-emerald-500/20 active:scale-95 dark:text-emerald-300"
        >
          <ImageIcon size={12} className="shrink-0" />
          <span>{label}</span>
        </button>
      );
    }
    if (ctx.onOpenLocalFile) {
      return (
        <button
          key={key}
          type="button"
          onClick={() => ctx.onOpenLocalFile?.(cleanPath)}
          title={`点击从本机实时预览或下载：${cleanPath}`}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 align-baseline font-mono text-[12.5px] font-medium text-[var(--accent)] ring-1 ring-[var(--accent)]/20 transition hover:brightness-95 active:scale-95"
        >
          <FileCode2 size={12} className="shrink-0" />
          <span>{label}</span>
        </button>
      );
    }
    return (
      <span key={key} title={cleanPath} className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 align-baseline font-mono text-[12.5px] font-medium text-[var(--accent)]">
        <FileCode2 size={12} className="shrink-0" />
        {label}
      </span>
    );
  }

  if (ctx.onOpenLocalFile && ctx.workspaceRoot) {
    const safeDocPath = resolveSafeWorkspaceDocLink(url, ctx.currentFilePath, ctx.workspaceRoot);
    if (safeDocPath) {
      return (
        <button
          key={key}
          type="button"
          data-doc-link={safeDocPath}
          onClick={() => ctx.onOpenLocalFile?.(safeDocPath)}
          title={`打开工作区文档：${safeDocPath}`}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--accent-soft)]/80 px-1.5 py-0.5 align-baseline font-medium text-[var(--accent)] ring-1 ring-[var(--accent)]/20 transition hover:bg-[var(--accent-soft)] active:scale-95"
        >
          <FileText size={12} className="shrink-0" />
          <span className="underline decoration-[var(--accent)]/40 underline-offset-2">{label}</span>
        </button>
      );
    }
  }

  return <span key={key}>{label}</span>;
}

/**
 * Pure-React XSS-safe inline Markdown parser:
 * supports `inline code`, `<br/>`, `**bold**`, `~~strikethrough~~`, `*italic*`,
 * `[label](url)` (with safe workspace doc links + `file://` pills), and `@mentions`.
 */
export function renderInline(text: string, keyPrefix: string, ctx: InlineContext): ReactNode[] {
  const tokenRe =
    /(`[^`\n]+`|<[bB][rR]\s*\/?>|\*\*(?:(?!\*\*)[^\n])+\*\*|~~(?:(?!~~)[^\n])+~~|(?<![A-Za-z0-9_*])\*(?:[^\s*\n]|[^\s*\n][^*\n]*[^\s*\n])\*(?![A-Za-z0-9_*])|\[[^\]]+\]\([^)]+\))/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(renderMentions(text.slice(last, match.index), ctx.agentNames, `${keyPrefix}-${idx++}`));
    }
    const tok = match[0];
    if (tok.startsWith('`') && tok.endsWith('`')) {
      nodes.push(<code key={`${keyPrefix}-c-${idx++}`} className="rounded-md bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[13px] text-[var(--ink)]">{tok.slice(1, -1)}</code>);
    } else if (/^<[bB][rR]\s*\/?>$/.test(tok)) {
      nodes.push(<br key={`${keyPrefix}-br-${idx++}`} />);
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      nodes.push(<strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-[var(--ink)]">{renderInline(tok.slice(2, -2), `${keyPrefix}-bi-${idx}`, ctx)}</strong>);
    } else if (tok.startsWith('~~') && tok.endsWith('~~')) {
      nodes.push(<del key={`${keyPrefix}-s-${idx++}`} className="text-[var(--ink-2)] line-through">{renderInline(tok.slice(2, -2), `${keyPrefix}-si-${idx}`, ctx)}</del>);
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      nodes.push(<em key={`${keyPrefix}-i-${idx++}`} className="italic">{renderInline(tok.slice(1, -1), `${keyPrefix}-ii-${idx}`, ctx)}</em>);
    } else if (tok.startsWith('[')) {
      const sep = tok.indexOf('](');
      nodes.push(renderMarkdownLink(tok.slice(1, sep), tok.slice(sep + 2, -1).trim(), `${keyPrefix}-l-${idx++}`, ctx));
    }
    last = match.index + tok.length;
  }

  if (last < text.length) nodes.push(renderMentions(text.slice(last), ctx.agentNames, `${keyPrefix}-end`));
  return nodes;
}

export function renderHeadingBlock(
  level: number,
  rawText: string,
  slug: string | undefined,
  key: string,
  isDoc: boolean,
  ctx: InlineContext,
): ReactNode {
  const children = renderInline(rawText, key, ctx);
  if (isDoc) {
    if (level === 1) return <h1 key={key} id={slug} className="mt-5 scroll-mt-4 border-b border-[var(--sep)] pb-2 text-[22px] font-bold tracking-tight text-[var(--ink)] first:mt-0">{children}</h1>;
    if (level === 2) return <h2 key={key} id={slug} className="mt-5 scroll-mt-4 text-[18px] font-semibold tracking-tight text-[var(--ink)] first:mt-0">{children}</h2>;
    if (level === 3) return <h3 key={key} id={slug} className="mt-4 scroll-mt-4 text-[15.5px] font-semibold tracking-tight text-[var(--ink)] first:mt-0">{children}</h3>;
    return <h4 key={key} className="mt-3 text-[14.5px] font-semibold tracking-tight text-[var(--ink)]">{children}</h4>;
  }

  const cls =
    level <= 2
      ? 'pt-1.5 text-[16px] font-bold tracking-tight text-[var(--ink)]'
      : 'pt-1 text-[15px] font-bold tracking-tight text-[var(--ink)]';
  return <div key={key} id={slug} className={cls}>{children}</div>;
}
