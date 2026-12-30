import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import type { Host, HostDiagnosticsState } from '@/types/musedesk';
import {
  HostDiagnosticsErrorCard,
  HostDiagnosticsOfflineCard,
  HostDiagnosticsReadyPreview,
} from './HostDiagnosticsPreview';

const CLI_DIAGNOSTICS_CMD = 'musedesk-node doctor --export';

export function formatDiagnosticsFilename(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `musedesk-diagnostics-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
}

export interface HostDiagnosticsSectionProps {
  open: boolean;
  host: Host;
  diagnosticsState?: HostDiagnosticsState;
  onRequestDiagnostics?: () => void;
}

export function HostDiagnosticsSection({
  open,
  host,
  diagnosticsState,
  onRequestDiagnostics,
}: HostDiagnosticsSectionProps) {
  const { pick } = useT();
  const isOnline = host.status === 'online';

  const [panelVisible, setPanelVisible] = useState(false);
  const [jsonExpanded, setJsonExpanded] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [copyJsonFallback, setCopyJsonFallback] = useState(false);
  const [copiedCli, setCopiedCli] = useState(false);
  const [copyCliFallback, setCopyCliFallback] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCopyTimer = () => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  };

  const resetLocalState = useCallback(() => {
    clearCopyTimer();
    setPanelVisible(false);
    setJsonExpanded(false);
    setCopiedJson(false);
    setCopyJsonFallback(false);
    setCopiedCli(false);
    setCopyCliFallback(false);
    setAnnouncement('');
  }, []);

  useEffect(() => {
    if (!open) resetLocalState();
  }, [open, resetLocalState]);

  useEffect(() => {
    resetLocalState();
  }, [host.id, resetLocalState]);

  useEffect(() => () => clearCopyTimer(), []);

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
    clearCopyTimer();
    copyTimerRef.current = setTimeout(() => {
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

  return (
    <div data-testid="host-diagnostics-section" className="mt-4 space-y-3 rounded-2xl bg-[var(--fill-2)] p-3.5 text-sm">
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
              {isLoading ? pick('正在收集…', 'Collecting…') : hasReadyReport ? pick('重新获取', 'Refresh') : pick('导出诊断摘要', 'Export Diagnostics')}
            </span>
          </button>
        )}
      </div>

      {!isOnline && (
        <HostDiagnosticsOfflineCard
          cliCommand={CLI_DIAGNOSTICS_CMD}
          copiedCli={copiedCli}
          copyCliFallback={copyCliFallback}
          pick={pick}
          onCopyCli={handleCopyCli}
        />
      )}

      {isOnline && hasError && <HostDiagnosticsErrorCard pick={pick} onRetry={handleExportClick} />}

      {isOnline && hasReadyReport && report && (
        <HostDiagnosticsReadyPreview
          report={report}
          prettyJson={prettyJson}
          jsonExpanded={jsonExpanded}
          copiedJson={copiedJson}
          copyJsonFallback={copyJsonFallback}
          pick={pick}
          onToggleJson={() => setJsonExpanded((v) => !v)}
          onCopyJson={handleCopyJson}
          onDownloadJson={handleDownloadJson}
        />
      )}

      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
