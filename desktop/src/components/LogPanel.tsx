import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogEntry } from '../api';
import { formatLogTime } from '../validation';

interface LogPanelProps {
  open: boolean;
  logs: LogEntry[];
  onClose: () => void;
  onClear: () => Promise<void>;
}

type StreamFilter = 'all' | 'stdout' | 'stderr' | 'system';

const FILTER_OPTIONS: { id: StreamFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'stdout', label: '输出' },
  { id: 'stderr', label: '错误' },
  { id: 'system', label: '系统' },
];

export function LogPanel({ open, logs, onClose, onClear }: LogPanelProps) {
  const [filter, setFilter] = useState<StreamFilter>('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [copied, setCopied] = useState(false);
  const terminalRef = useRef<HTMLDivElement | null>(null);

  const visibleLogs = useMemo(() => {
    if (filter === 'all') {
      return logs;
    }
    return logs.filter((entry) => entry.stream === filter);
  }, [logs, filter]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const lastVisibleSeq =
    visibleLogs.length > 0 ? visibleLogs[visibleLogs.length - 1].seq : 0;

  useEffect(() => {
    if (!open || !autoScroll || !terminalRef.current) {
      return;
    }
    terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [open, autoScroll, lastVisibleSeq]);

  if (!open) {
    return null;
  }

  async function handleClear() {
    setClearing(true);
    try {
      await onClear();
    } finally {
      setClearing(false);
    }
  }

  async function handleCopy() {
    const text = visibleLogs
      .map((item) => `[${formatLogTime(item.tsMs)}] [${item.stream}] ${item.line}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure in headless test environments.
    }
  }

  return (
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <aside className="drawer-panel" role="dialog" aria-modal="true" aria-label="节点运行日志">
        <div className="drawer-header">
          <div>
            <h2 className="card-title">节点运行日志</h2>
            <p className="card-subtitle">实时保留最近 200 条记录，用于排查连接与启动问题</p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            关闭
          </button>
        </div>

        <div className="drawer-toolbar">
          <div className="tab-group" role="tablist" aria-label="日志级别筛选">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={filter === opt.id}
                className={`tab-btn ${filter === opt.id ? 'active' : ''}`}
                onClick={() => setFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="action-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
              />
              自动滚动
            </label>
            <button
              type="button"
              className="btn btn-sm"
              disabled={visibleLogs.length === 0}
              onClick={() => void handleCopy()}
            >
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={clearing || logs.length === 0}
              onClick={() => void handleClear()}
            >
              {clearing ? '清空中…' : '清空'}
            </button>
          </div>
        </div>

        <div ref={terminalRef} className="log-terminal" data-testid="log-terminal">
          {visibleLogs.length === 0 ? (
            <div className="log-empty">暂无日志记录</div>
          ) : (
            visibleLogs.map((entry) => {
              const streamClass =
                entry.stream === 'stderr'
                  ? 'log-stream-stderr'
                  : entry.stream === 'system'
                    ? 'log-stream-system'
                    : 'log-stream-stdout';
              return (
                <div key={entry.seq} className="log-row">
                  <span className="log-ts">{formatLogTime(entry.tsMs)}</span>
                  <span className={`log-stream ${streamClass}`}>{entry.stream}</span>
                  <span>{entry.line}</span>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
