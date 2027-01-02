import { Copy, Download } from 'lucide-react';
import {
  buildThreadChatMarkdown,
  buildThreadExportFilename,
  getExportableChatMessages,
} from '@/features/chat/chatExportHelpers';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { downloadMarkdownFile } from '@/lib/markdownExport';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Thread } from '@/types/musedesk';

export interface ChatExportMenuItemsProps {
  thread: Thread;
  agents?: Agent[];
  onAfterAction?: () => void;
  onFlash?: (msg: string) => void;
}

export function ChatExportMenuItems({
  thread,
  agents = [],
  onAfterAction,
  onFlash,
}: ChatExportMenuItemsProps) {
  const { pick, locale } = useT();
  const storeFlash = useWorkspaceStore((s) => s.flash);
  const notify = onFlash ?? storeFlash;
  const isZh = locale === 'zh-CN';
  const hasMessages = getExportableChatMessages(thread).length > 0;

  const handleCopy = async () => {
    if (!hasMessages) return;
    const markdown = buildThreadChatMarkdown({ thread, agents, isZh });
    const ok = await copyTextWithFallback(markdown);
    notify(
      ok
        ? pick('已复制对话 Markdown', 'Copied chat Markdown')
        : pick('剪贴板不可用，请点击「下载对话 .md」保存。', 'Clipboard is unavailable. Click Download Chat .md to save.'),
    );
    if (ok) onAfterAction?.();
  };

  const handleDownload = () => {
    if (!hasMessages) return;
    const filename = buildThreadExportFilename(thread.name);
    const markdown = buildThreadChatMarkdown({ thread, agents, isZh });
    const ok = downloadMarkdownFile(filename, markdown);
    notify(
      ok
        ? pick(`已下载 ${filename}`, `Downloaded ${filename}`)
        : pick('当前环境不支持直接下载，请改用「复制对话 Markdown」。', 'Direct download is unavailable here. Use Copy Chat Markdown instead.'),
    );
    if (ok) onAfterAction?.();
  };

  const btnCls =
    'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent';

  return (
    <div data-testid="chat-export-menu-items">
      <button
        type="button"
        data-testid="chat-export-copy-md"
        disabled={!hasMessages}
        onClick={() => void handleCopy()}
        className={btnCls}
      >
        <Copy size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <span>{pick('复制对话 Markdown', 'Copy Chat Markdown')}</span>
      </button>
      <button
        type="button"
        data-testid="chat-export-download-md"
        disabled={!hasMessages}
        onClick={handleDownload}
        className={btnCls}
      >
        <Download size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <span>{pick('下载对话 .md', 'Download Chat .md')}</span>
      </button>
      {!hasMessages && (
        <p data-testid="chat-export-empty-hint" className="px-2.5 pt-0.5 pb-1 text-[10.5px] leading-relaxed text-[var(--ink-3)]">
          {pick('当前会话暂无已加载消息，发送或加载消息后即可导出。', 'No loaded messages yet. Send or load messages to export.')}
        </p>
      )}
    </div>
  );
}
