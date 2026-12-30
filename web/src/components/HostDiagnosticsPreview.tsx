import { AlertCircle, Check, ChevronDown, ChevronRight, Copy, Download, ShieldCheck } from 'lucide-react';
import type { DiagnosticsReport } from '@/types/musedesk';

export type PickFn = (zh: string, en: string) => string;

export interface HostDiagnosticsOfflineCardProps {
  cliCommand: string;
  copiedCli: boolean;
  copyCliFallback: boolean;
  pick: PickFn;
  onCopyCli: () => void;
}

export function HostDiagnosticsOfflineCard({
  cliCommand,
  copiedCli,
  copyCliFallback,
  pick,
  onCopyCli,
}: HostDiagnosticsOfflineCardProps) {
  return (
    <div data-testid="host-diagnostics-offline" className="space-y-2">
      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#14161f] px-3 py-2 font-mono text-xs text-zinc-100">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">$ {cliCommand}</code>
        <button
          type="button"
          data-testid="host-diagnostics-cli-copy"
          onClick={onCopyCli}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/25"
        >
          {copiedCli ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{copiedCli ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
        </button>
      </div>
      {copyCliFallback && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {pick(
            '当前浏览器限制自动复制，请手动选择上方命令复制。',
            'Clipboard access is unavailable here. Please select and copy the command above.',
          )}
        </p>
      )}
    </div>
  );
}

export interface HostDiagnosticsErrorCardProps {
  pick: PickFn;
  onRetry: () => void;
}

export function HostDiagnosticsErrorCard({ pick, onRetry }: HostDiagnosticsErrorCardProps) {
  return (
    <div
      data-testid="host-diagnostics-error"
      className="space-y-2 rounded-xl bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
    >
      <div className="flex items-start gap-2">
        <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 leading-relaxed">
          {pick(
            '获取诊断摘要失败，请确认本机节点在线并已更新，也可以在终端运行 musedesk-node doctor --export。',
            'Failed to fetch diagnostics. Make sure the node is online and updated, or run musedesk-node doctor --export in your terminal.',
          )}
        </div>
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex h-7 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
        >
          {pick('重试', 'Retry')}
        </button>
      </div>
    </div>
  );
}

export interface HostDiagnosticsReadyPreviewProps {
  report: DiagnosticsReport;
  prettyJson: string;
  jsonExpanded: boolean;
  copiedJson: boolean;
  copyJsonFallback: boolean;
  pick: PickFn;
  onToggleJson: () => void;
  onCopyJson: () => void;
  onDownloadJson: () => void;
}

export function HostDiagnosticsReadyPreview({
  report,
  prettyJson,
  jsonExpanded,
  copiedJson,
  copyJsonFallback,
  pick,
  onToggleJson,
  onCopyJson,
  onDownloadJson,
}: HostDiagnosticsReadyPreviewProps) {
  const readyEngines = report.engines.filter((e) => e.ready).length;
  const totalEngines = report.engines.length;
  const errorCount = report.recentErrors.length;
  const nodeVersionLabel = report.nodeVersion
    ? report.nodeVersion.startsWith('v')
      ? report.nodeVersion
      : `v${report.nodeVersion}`
    : 'v0.0.0';

  return (
    <div data-testid="host-diagnostics-preview" className="space-y-2.5 border-t border-[var(--sep)] pt-3">
      <div className="flex items-center gap-1.5 rounded-xl bg-emerald-500/10 px-2.5 py-2 text-xs text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
        <ShieldCheck size={14} className="shrink-0" aria-hidden="true" />
        <span>
          {pick(
            '已自动脱敏：不含密钥、Token、聊天正文与本机用户名路径',
            'Redacted: excludes API keys, tokens, chat text, and local home paths',
          )}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0 rounded-xl bg-[var(--surface-solid)] px-3 py-2">
          <div className="text-[11px] text-[var(--ink-2)]">{pick('节点与系统', 'Node & System')}</div>
          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-[var(--ink)]">
            {`${nodeVersionLabel} · ${report.os}/${report.arch}`}
          </div>
        </div>
        <div className="min-w-0 rounded-xl bg-[var(--surface-solid)] px-3 py-2">
          <div className="text-[11px] text-[var(--ink-2)]">{pick('引擎就绪', 'Ready Engines')}</div>
          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-[var(--ink)]">{`${readyEngines} / ${totalEngines}`}</div>
        </div>
        <div className="min-w-0 rounded-xl bg-[var(--surface-solid)] px-3 py-2">
          <div className="text-[11px] text-[var(--ink-2)]">{pick('运行与回收', 'Active / Evicted')}</div>
          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-[var(--ink)]">
            {pick(
              `${report.runtime.activeSessionCount} 活跃 · 已回收 ${report.runtime.evictedIdleSessions}`,
              `${report.runtime.activeSessionCount} active · ${report.runtime.evictedIdleSessions} evicted`,
            )}
          </div>
        </div>
        <div className="min-w-0 rounded-xl bg-[var(--surface-solid)] px-3 py-2">
          <div className="text-[11px] text-[var(--ink-2)]">{pick('近期错误', 'Recent Errors')}</div>
          <div className={`mt-0.5 truncate font-mono text-xs font-semibold ${errorCount > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--ink)]'}`}>
            {errorCount > 0 ? pick(`${errorCount} 条`, `${errorCount}`) : pick('无近期错误', 'None')}
          </div>
        </div>
      </div>

      <div>
        <button
          type="button"
          data-testid="host-diagnostics-json-toggle"
          aria-expanded={jsonExpanded}
          onClick={onToggleJson}
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-2)] transition hover:text-[var(--ink)]"
        >
          {jsonExpanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          <span>{jsonExpanded ? pick('收起 JSON 原文', 'Hide raw JSON') : pick('查看脱敏 JSON 原文', 'Show redacted JSON')}</span>
        </button>
        {jsonExpanded && (
          <pre
            data-testid="host-diagnostics-json-pre"
            className="mt-2 max-h-[220px] overflow-auto rounded-xl bg-[#14161f] p-3 font-mono text-[11px] leading-relaxed text-zinc-100 break-all whitespace-pre-wrap"
          >
            {prettyJson}
          </pre>
        )}
      </div>

      {copyJsonFallback && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {pick(
            '当前浏览器限制自动复制，请展开 JSON 原文手动复制或直接下载文件。',
            'Clipboard access is unavailable here. Expand the JSON to copy manually or download the file.',
          )}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          data-testid="host-diagnostics-copy-btn"
          onClick={onCopyJson}
          className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] sm:w-auto"
        >
          {copiedJson ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
          <span>{copiedJson ? pick('已复制', 'Copied') : pick('一键复制', 'Copy JSON')}</span>
        </button>
        <button
          type="button"
          data-testid="host-diagnostics-download-btn"
          onClick={onDownloadJson}
          className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 dark:bg-[#0068d6] sm:w-auto"
        >
          <Download size={13} aria-hidden="true" />
          <span>{pick('下载 .json', 'Download .json')}</span>
        </button>
      </div>
    </div>
  );
}
