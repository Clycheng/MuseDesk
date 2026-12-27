import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import type { Host, HostDiagnosticsState } from '@/types/musedesk';

const CLI_DIAGNOSTICS_CMD = 'musedesk-node doctor --export';

function formatDiagnosticsFilename(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = now.getFullYear();
  const m = pad(now.getMonth() + 1);
  const d = pad(now.getDate());
  const hh = pad(now.getHours());
  const mm = pad(now.getMinutes());
  return `musedesk-diagnostics-${y}${m}${d}-${hh}${mm}.json`;
}

export function HostDiagnosticsSection({
  open,
  host,
  diagnosticsState,
  onRequestDiagnostics,
}: {
  open: boolean;
  host: Host;
  diagnosticsState?: HostDiagnosticsState;
  onRequestDiagnostics?: () => void;
}) {
  const { pick } = useT();
  const isOnline = host.status === 'online';

  const [panelVisible, setPanelVisible] = useState(false);
  const [jsonExpanded, setJsonExpanded] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [copyJsonFallback, setCopyJsonFallback] = useState(false);
  const [copiedCli, setCopiedCli] = useState(false);
  const [copyCliFallback, setCopyCliFallback] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  const resetLocalState = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setPanelVisible(false);
    setJsonExpanded(false);
    setCopiedJson(false);
    setCopyJsonFallback(false);
    setCopiedCli(false);
    setCopyCliFallback(false);
    setAnnouncement('');
  }, []);

  useEffect(() => {
    if (!open) {
      resetLocalState();
    }
  }, [open, resetLocalState]);

  useEffect(() => {
    resetLocalState();
  }, [host.id, resetLocalState]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const status = diagnosticsState?.status ?? 'idle';
  const report = diagnosticsState?.report;
  const isLoading = status === 'loading';
  const hasReadyReport = panelVisible && status === 'ready' && Boolean(report);
  const hasError = panelVisible && status === 'error';

  const prettyJson = useMemo(() => {
    if (!report) return '';
    try {
      return JSON.stringify(report, null, 2);
    } catch {
      return '';
    }
  }, [report]);

  const scheduleResetCopy = (onClear: () => void) => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      onClear();
    }, 1600);
  };

  const handleExportClick = () => {
    if (!isOnline || isLoading) return;
    setPanelVisible(true);
    setCopyJsonFallback(false);
    onRequestDiagnostics?.();
  };

  const handleCopyCli = async () => {
    const ok = await copyTextWithFallback(CLI_DIAGNOSTICS_CMD);
    if (ok) {
      setCopiedCli(true);
      setCopyCliFallback(false);
      setAnnouncement(pick('已复制终端命令', 'CLI command copied'));
      scheduleResetCopy(() => setCopiedCli(false));
    } else {
      setCopiedCli(false);
      setCopyCliFallback(true);
    }
  };

  const handleCopyJson = async () => {
    if (!prettyJson) return;
    const ok = await copyTextWithFallback(prettyJson);
    if (ok) {
      setCopiedJson(true);
      setCopyJsonFallback(false);
      setAnnouncement(pick('已复制脱敏诊断摘要', 'Redacted diagnostics copied'));
      scheduleResetCopy(() => setCopiedJson(false));
    } else {
      setCopiedJson(false);
      setCopyJsonFallback(true);
    }
  };

  const handleDownloadJson = () => {
    if (!prettyJson) return;
    const blob = new Blob([prettyJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = formatDiagnosticsFilename(new Date());
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setAnnouncement(pick('已下载脱敏诊断摘要', 'Redacted diagnostics downloaded'));
  };

  const readyEngines = report ? report.engines.filter((e) => e.ready).length : 0;
  const totalEngines = report ? report.engines.length : 0;
  const errorCount = report ? report.recentErrors.length : 0;
  const nodeVersionLabel = report?.nodeVersion
    ? report.nodeVersion.startsWith('v')
      ? report.nodeVersion
      : `v${report.nodeVersion}`
    : 'v0.0.0';

  return (
    <div
      data-testid="host-diagnostics-section"
      className="mt-4 space-y-3 rounded-2xl bg-[var(--fill-2)] p-3.5 text-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
            <FileText size={14} className="shrink-0 text-[var(--ink-2)]" aria-hidden="true" />
            <span>{pick('脱敏诊断摘要', 'Redacted Diagnostics')}</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
            {isOnline
              ? pick(
                  '导出节点版本、引擎就绪状态与近期脱敏错误，不含密钥、聊天内容与本机用户名。',
                  'Export node version, engine readiness, and recent redacted errors. Excludes keys, chats, and local usernames.',
                )
              : pick(
                  '主机当前离线，请在本机终端运行下方命令导出脱敏诊断摘要：',
                  'Host is offline. Run this command in your local terminal to export redacted diagnostics:',
                )}
          </p>
        </div>

        {isOnline && (
          <button
            type="button"
            data-testid="host-diagnostics-export-btn"
            data-loading={isLoading ? 'true' : undefined}
            disabled={isLoading}
            onClick={handleExportClick}
            className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
              hasReadyReport
                ? 'bg-[var(--fill)] text-[var(--ink)] hover:bg-[var(--fill-strong)]'
                : 'bg-[var(--accent)] text-white hover:brightness-110 dark:bg-[#0068d6]'
            }`}
          >
            {isLoading && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
            <span>
              {isLoading
                ? pick('正在收集…', 'Collecting…')
                : hasReadyReport
                  ? pick('重新获取', 'Refresh')
                  : pick('导出诊断摘要', 'Export Diagnostics')}
            </span>
          </button>
        )}
      </div>

      {!isOnline && (
        <div data-testid="host-diagnostics-offline" className="space-y-2">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#14161f] px-3 py-2 font-mono text-xs text-zinc-100">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">
              $ {CLI_DIAGNOSTICS_CMD}
            </code>
            <button
              type="button"
              data-testid="host-diagnostics-cli-copy"
              onClick={handleCopyCli}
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
      )}

      {isOnline && hasError && (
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
              onClick={handleExportClick}
              className="inline-flex h-7 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
            >
              {pick('重试', 'Retry')}
            </button>
          </div>
        </div>
      )}

      {isOnline && hasReadyReport && report && (
        <div
          data-testid="host-diagnostics-preview"
          className="space-y-2.5 border-t border-[var(--sep)] pt-3"
        >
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
              <div className="mt-0.5 truncate font-mono text-xs font-semibold text-[var(--ink)]">
                {`${readyEngines} / ${totalEngines}`}
              </div>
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
              <div
                className={`mt-0.5 truncate font-mono text-xs font-semibold ${
                  errorCount > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--ink)]'
                }`}
              >
                {errorCount > 0 ? pick(`${errorCount} 条`, `${errorCount}`) : pick('无近期错误', 'None')}
              </div>
            </div>
          </div>

          <div>
            <button
              type="button"
              data-testid="host-diagnostics-json-toggle"
              aria-expanded={jsonExpanded}
              onClick={() => setJsonExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-2)] transition hover:text-[var(--ink)]"
            >
              {jsonExpanded ? (
                <ChevronDown size={14} aria-hidden="true" />
              ) : (
                <ChevronRight size={14} aria-hidden="true" />
              )}
              <span>
                {jsonExpanded
                  ? pick('收起 JSON 原文', 'Hide raw JSON')
                  : pick('查看脱敏 JSON 原文', 'Show redacted JSON')}
              </span>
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
              onClick={handleCopyJson}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] sm:w-auto"
            >
              {copiedJson ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              <span>{copiedJson ? pick('已复制', 'Copied') : pick('一键复制', 'Copy JSON')}</span>
            </button>
            <button
              type="button"
              data-testid="host-diagnostics-download-btn"
              onClick={handleDownloadJson}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 dark:bg-[#0068d6] sm:w-auto"
            >
              <Download size={13} aria-hidden="true" />
              <span>{pick('下载 .json', 'Download .json')}</span>
            </button>
          </div>
        </div>
      )}

      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
