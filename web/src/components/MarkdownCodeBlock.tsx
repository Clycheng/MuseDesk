import { AlertCircle, Check, ChevronDown, ChevronUp, Copy, WrapText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  buildCodeBlockView,
  formatCodeLineCount,
  normalizeCodeLang,
} from '@/components/markdownCodeBlockLogic';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';

const COPY_SUCCESS_RESET_MS = 1500;
const COPY_FAILED_RESET_MS = 3000;

export interface CodeBlockProps {
  lang: string;
  code: string;
  streaming?: boolean;
}

type CopyStatus = 'idle' | 'copied' | 'failed';
type TimerHandle = ReturnType<typeof setTimeout>;

function scheduleTimer(fn: () => void, ms: number): TimerHandle {
  return typeof window !== 'undefined' && typeof window.setTimeout === 'function'
    ? (window.setTimeout(fn, ms) as unknown as TimerHandle)
    : setTimeout(fn, ms);
}

function clearTimer(id: TimerHandle): void {
  if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
    window.clearTimeout(id as unknown as number);
    return;
  }
  clearTimeout(id);
}

export function MarkdownCodeBlock({ lang, code, streaming = false }: CodeBlockProps) {
  const { pick, locale } = useT();
  const isZh = locale !== 'en';
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const [wrapped, setWrapped] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const timerRef = useRef<TimerHandle | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimer(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const view = buildCodeBlockView(code, { expanded, streaming });
  const displayLang = normalizeCodeLang(lang);

  const handleCopy = async () => {
    const ok = await copyTextWithFallback(code);
    if (!mountedRef.current) return;
    if (timerRef.current !== null) {
      clearTimer(timerRef.current);
      timerRef.current = null;
    }
    setCopyStatus(ok ? 'copied' : 'failed');
    timerRef.current = scheduleTimer(
      () => {
        timerRef.current = null;
        if (mountedRef.current) setCopyStatus('idle');
      },
      ok ? COPY_SUCCESS_RESET_MS : COPY_FAILED_RESET_MS,
    );
  };

  return (
    <div className="my-2 overflow-hidden rounded-2xl bg-[#12141c] text-zinc-100 ring-1 ring-white/8">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-3.5 py-1.5 text-[11px] text-zinc-400">
        <div className="flex items-center gap-2">
          <span className="font-mono uppercase">{displayLang}</span>
          {view.totalLines > 0 && (
            <span
              data-codeblock-lines={view.totalLines}
              className="rounded-md bg-white/8 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300 tabular-nums"
            >
              {formatCodeLineCount(view.totalLines, isZh)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-codeblock-action="wrap"
            aria-pressed={wrapped}
            onClick={() => setWrapped((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
              wrapped ? 'bg-sky-500/25 text-sky-200' : 'bg-white/10 text-zinc-200 hover:bg-white/20'
            }`}
          >
            <WrapText size={11} aria-hidden="true" />
            <span>{wrapped ? pick('取消换行', 'Unwrap') : pick('自动换行', 'Wrap lines')}</span>
          </button>
          <button
            type="button"
            data-codeblock-action="copy"
            onClick={() => void handleCopy()}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
              copyStatus === 'failed'
                ? 'bg-amber-500/25 text-amber-200 hover:bg-amber-500/35'
                : 'bg-white/10 text-zinc-200 hover:bg-white/20'
            }`}
          >
            {copyStatus === 'copied' ? (
              <Check size={11} className="text-emerald-400" aria-hidden="true" />
            ) : copyStatus === 'failed' ? (
              <AlertCircle size={11} className="text-amber-300" aria-hidden="true" />
            ) : (
              <Copy size={11} aria-hidden="true" />
            )}
            <span>
              {copyStatus === 'copied'
                ? pick('已复制', 'Copied')
                : copyStatus === 'failed'
                  ? pick('复制失败', 'Copy failed')
                  : pick('复制', 'Copy')}
            </span>
          </button>
        </div>
      </div>

      {copyStatus === 'failed' && (
        <div
          role="status"
          data-codeblock-status="copy-failed"
          className="border-b border-amber-400/20 bg-amber-500/12 px-3.5 py-1.5 text-[11px] font-medium text-amber-200"
        >
          {pick('剪贴板不可用，请手动选中代码复制', 'Clipboard unavailable — select the code to copy manually')}
        </div>
      )}

      <pre
        className={`px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed ${
          wrapped ? 'overflow-x-hidden whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-pre'
        }`}
      >
        <code>{view.visibleCode}</code>
      </pre>

      {view.isCollapsible && (
        <div className="border-t border-white/8 bg-white/[0.03]">
          <button
            type="button"
            data-codeblock-action="toggle-expand"
            aria-expanded={!view.isCollapsed}
            onClick={() => setExpanded((v) => !v)}
            className="flex w-full items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:bg-white/8 hover:text-white"
          >
            {view.isCollapsed ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronUp size={12} aria-hidden="true" />}
            <span>
              {view.isCollapsed
                ? pick(`展开全部（${view.totalLines} 行）`, `Expand all (${view.totalLines} lines)`)
                : pick('收起代码', 'Collapse code')}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

export const CodeBlock = MarkdownCodeBlock;
