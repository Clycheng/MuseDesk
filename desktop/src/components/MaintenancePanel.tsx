import { useState } from 'react';
import type { MaintenanceCategoryReport, MaintenanceReport, MaintenanceStatusPayload } from '../api';
import { formatBytes } from '../enginePresets';
import { extractErrorMessage } from '../validation';

interface MaintenancePanelProps {
  maintenance: MaintenanceStatusPayload | null;
  onRefresh: () => Promise<void>;
  onDryRun: (includeDevCaches: boolean) => Promise<MaintenanceReport>;
  onClean: () => Promise<MaintenanceReport>;
  onSetAuto: (enabled: boolean) => Promise<void>;
}

function summarizeSafeReclaimable(report: MaintenanceReport): number {
  const safeSum = report.categories
    .filter((cat) => cat.layer !== 'L4')
    .reduce((acc, cat) => acc + cat.reclaimableBytes, 0);
  return report.categories.length > 0 ? safeSum : report.totalReclaimableBytes;
}

export function MaintenancePanel({
  maintenance,
  onRefresh,
  onDryRun,
  onClean,
  onSetAuto,
}: MaintenancePanelProps) {
  const [includeDevCaches, setIncludeDevCaches] = useState(false);
  const [previewReport, setPreviewReport] = useState<MaintenanceReport | null>(null);
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [busy, setBusy] = useState<'refresh' | 'dryrun' | 'clean' | 'auto' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const report = maintenance?.report ?? null;
  const activeBreakdown = previewReport ?? report;

  async function handleRefresh() {
    setError(null);
    setBusy('refresh');
    try {
      await onRefresh();
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleDryRun() {
    setError(null);
    setNotice(null);
    setBusy('dryrun');
    try {
      const next = await onDryRun(includeDevCaches);
      setPreviewReport(next);
      setNotice(
        includeDevCaches
          ? '预览完成（L4 个人开发缓存仅只读展示，不会参与一键释放）。'
          : '预览完成，下方列出了将要安全清理的托管项目。',
      );
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleClean() {
    setError(null);
    setNotice(null);
    setBusy('clean');
    try {
      const result = await onClean();
      setPreviewReport(result);
      const freedText = formatBytes(result.totalFreedBytes);
      setNotice(
        result.lastAuditSummary
          ? `安全释放完成：共释放 ${freedText}（${result.lastAuditSummary}）。`
          : `安全释放完成：共释放 ${freedText}，未触碰任何非托管或 L4 个人目录。`,
      );
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleToggleAuto() {
    if (!report) return;
    setError(null);
    setBusy('auto');
    try {
      await onSetAuto(!report.config.autoEnabled);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function renderCategory(cat: MaintenanceCategoryReport) {
    const isL4 = cat.layer === 'L4';
    const isExpanded = expandedCat === cat.id;
    const sizeText =
      activeBreakdown?.mode === 'clean' && cat.freedBytes > 0
        ? `已释放 ${formatBytes(cat.freedBytes)}`
        : `可释放 ${formatBytes(cat.reclaimableBytes)}`;

    return (
      <div key={`${cat.layer}-${cat.id}`} className="maint-cat-row">
        <div className="maint-cat-head">
          <div className="engine-title-row">
            <span className="meta-pill mono">{cat.layer}</span>
            <span className="engine-name">{cat.label}</span>
            {isL4 && <span className="meta-pill">仅只读预览 · 不自动删</span>}
          </div>
          <div className="action-row">
            <span className="inline-note mono">
              {cat.itemCount} 项 · {sizeText}
            </span>
            {cat.items.length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setExpandedCat(isExpanded ? null : cat.id)}
              >
                {isExpanded ? '收起路径' : '查看路径'}
              </button>
            )}
          </div>
        </div>

        {isExpanded && cat.items.length > 0 && (
          <div className="maint-items-box mono">
            {cat.items.slice(0, 20).map((item) => (
              <div key={`${item.path}-${item.action}`} className="maint-item-line">
                <span title={item.path}>{item.path}</span>
                <span>{formatBytes(item.sizeBytes)}</span>
              </div>
            ))}
            {cat.items.length > 20 && (
              <div className="inline-note">仅展示前 20 条，共 {cat.items.length} 条</div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <section id="section-maintenance" className="card" aria-label="存储与性能管家">
      <div className="card-header">
        <div>
          <h2 className="card-title">存储与性能管家</h2>
          <p className="card-subtitle">
            离线可用，只清理 MuseDesk 托管日志、临时产物与过期工作树，绝不误删个人文件。
          </p>
        </div>
        <div className="action-row">
          {report && (
            <span
              className={`status-badge ${report.disk.lowDiskAlert ? 'status-notPaired' : 'status-running'}`}
            >
              <span className="status-dot" aria-hidden="true" />
              {report.disk.lowDiskAlert ? '磁盘空间偏低' : '存储健康'}
            </span>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== null}
            onClick={() => void handleRefresh()}
          >
            {busy === 'refresh' ? '刷新中…' : '刷新'}
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <span className="alert-text">{error}</span>
        </div>
      )}
      {notice && (
        <div className="alert alert-success" role="status">
          <span className="alert-text">{notice}</span>
        </div>
      )}

      {!report ? (
        <div className="empty-box">
          暂未获取到存储体检结果，请点击右上角「刷新」重新调用本地节点体检。
        </div>
      ) : (
        <>
          <div className="maint-metrics">
            <div className="info-item">
              <span className="info-label">MuseDesk 托管占用</span>
              <span className="info-value mono">{formatBytes(report.managedBytes)}</span>
            </div>
            <div className="info-item">
              <span className="info-label">可安全释放（L1–L3）</span>
              <span className="info-value mono">
                {formatBytes(summarizeSafeReclaimable(activeBreakdown ?? report))}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">所在磁盘可用空间</span>
              <span className="info-value mono">
                {formatBytes(report.disk.freeBytes)} ({report.disk.freePercent.toFixed(1)}%)
              </span>
            </div>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">后台定时自动优化</div>
              <div className="setting-hint">
                每 {report.config.intervalHours} 小时自动清理托管日志与过期临时目录（不触碰 L4
                个人开发缓存）
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={report.config.autoEnabled}
              aria-label="后台定时自动优化"
              className="switch"
              disabled={busy !== null}
              onClick={() => void handleToggleAuto()}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="action-row" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={() => void handleDryRun()}
            >
              {busy === 'dryrun' ? '扫描预览中…' : 'Dry-Run 预览'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy !== null}
              onClick={() => void handleClean()}
            >
              {busy === 'clean' ? '安全释放中…' : '一键安全释放'}
            </button>
            <label className="checkbox-label">
              <input
                type="checkbox"
                name="includeDevCaches"
                checked={includeDevCaches}
                disabled={busy !== null}
                onChange={(e) => setIncludeDevCaches(e.target.checked)}
              />
              预览附带 L4 个人开发缓存（只读，绝不自动删）
            </label>
          </div>

          {activeBreakdown && activeBreakdown.categories.length > 0 && (
            <div className="maint-cat-list">
              {activeBreakdown.categories.map((cat) => renderCategory(cat))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
