import { useState } from 'react';
import type { UpdateCheckResult } from '../api';
import { formatBytes } from '../enginePresets';
import type { UpdateDownloadState } from '../useUpdateDownload';

interface UpdateBannerProps {
  updateInfo: UpdateCheckResult | null;
  showUpToDate: boolean;
  updateError: string | null;
  checking: boolean;
  download: UpdateDownloadState;
  onRetryCheck: () => void;
  onOpenExternalUrl: (url: string) => void;
  onDismiss: () => void;
}

function progressLabel(status: string | undefined): string {
  if (status === 'verifying') return '正在校验 SHA256…';
  if (status === 'started') return '正在连接下载…';
  return '正在下载安装包…';
}

export function UpdateBanner({
  updateInfo,
  showUpToDate,
  updateError,
  checking,
  download,
  onRetryCheck,
  onOpenExternalUrl,
  onDismiss,
}: UpdateBannerProps) {
  const [copiedSha, setCopiedSha] = useState(false);

  if (updateError) {
    return (
      <div className="alert alert-error" role="alert">
        <span className="alert-text">检查更新失败：{updateError}</span>
        <div className="action-row">
          <button type="button" className="btn btn-sm" disabled={checking} onClick={onRetryCheck}>
            重试
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
            关闭
          </button>
        </div>
      </div>
    );
  }

  if (!updateInfo) {
    return null;
  }

  if (!updateInfo.hasUpdate) {
    if (!showUpToDate) {
      return null;
    }
    return (
      <div className="alert alert-success" role="status">
        <span>当前已是最新版本 v{updateInfo.currentVersion}。</span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
          知道了
        </button>
      </div>
    );
  }

  async function handleCopySha() {
    if (!updateInfo?.sha256) return;
    try {
      await navigator.clipboard.writeText(updateInfo.sha256);
      setCopiedSha(true);
      window.setTimeout(() => setCopiedSha(false), 1800);
    } catch {
      // Ignore clipboard failures in headless environments.
    }
  }

  const canInAppDownload = Boolean(updateInfo.downloadUrl && updateInfo.sha256);
  const pct = download.progress?.percent ?? null;

  return (
    <section className="update-banner" aria-label="版本更新提示">
      <div className="card-header" style={{ marginBottom: 8 }}>
        <div className="engine-title-row">
          <strong className="card-title">
            发现新版本 v{updateInfo.latestVersion}（当前 v{updateInfo.currentVersion}）
          </strong>
          <span className="meta-pill">
            {updateInfo.signed ? '已签名更新包' : '测试版未签名 · 内置 SHA256 强校验'}
          </span>
        </div>
        {!download.downloading && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
            稍后再说
          </button>
        )}
      </div>

      {updateInfo.notes && <p className="update-notes">{updateInfo.notes}</p>}

      {updateInfo.sha256 && (
        <div className="update-sha-row">
          <span className="inline-note mono" title={updateInfo.sha256}>
            SHA256: {updateInfo.sha256}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => void handleCopySha()}>
            {copiedSha ? '已复制' : '复制校验码'}
          </button>
        </div>
      )}

      {download.error && (
        <div className="alert alert-error" role="alert" style={{ marginTop: 10, marginBottom: 0 }}>
          <span className="alert-text">{download.error}</span>
        </div>
      )}

      {download.downloading && (
        <div className="download-box" aria-live="polite">
          <div className="download-meta">
            <span>{progressLabel(download.progress?.status)}</span>
            <span className="mono">
              {download.progress
                ? `${formatBytes(download.progress.downloadedBytes)}${
                    download.progress.totalBytes
                      ? ` / ${formatBytes(download.progress.totalBytes)}`
                      : ''
                  }${pct != null ? ` (${pct}%)` : ''}`
                : '准备中…'}
            </span>
          </div>
          <div className="progress-track" role="progressbar" aria-valuenow={pct ?? undefined}>
            <div
              className={`progress-fill ${pct == null ? 'progress-indeterminate' : ''}`}
              style={pct != null ? { width: `${Math.min(100, Math.max(0, pct))}%` } : undefined}
            />
          </div>
          <div className="action-row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => void download.cancelDownload()}
            >
              取消下载
            </button>
          </div>
        </div>
      )}

      {download.downloaded && download.downloaded.verified && (
        <div className="alert alert-success" role="status" style={{ marginTop: 10, marginBottom: 0 }}>
          <div>
            <div style={{ fontWeight: 600 }}>
              ✓ SHA256 校验通过：{download.downloaded.fileName}（
              {formatBytes(download.downloaded.sizeBytes)}）
            </div>
            <div className="inline-note" style={{ marginTop: 3 }}>
              测试版安装包暂未接入商业签名证书，打开安装若遇系统安全提醒，可参考页面底部「2 步放行」。
            </div>
            <div className="action-row" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void download.openFile(download.downloaded!.filePath, false)}
              >
                立即打开安装
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void download.openFile(download.downloaded!.filePath, true)}
              >
                打开所在文件夹
              </button>
            </div>
          </div>
        </div>
      )}

      {!download.downloading && !download.downloaded && (
        <div className="action-row" style={{ marginTop: 10 }}>
          {canInAppDownload ? (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() =>
                void download.startDownload(updateInfo.downloadUrl!, updateInfo.sha256!)
              }
            >
              下载并校验安装包
            </button>
          ) : (
            updateInfo.downloadUrl && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onOpenExternalUrl(updateInfo.downloadUrl!)}
              >
                下载安装包
              </button>
            )
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onOpenExternalUrl(updateInfo.releaseUrl)}
          >
            查看发布页
          </button>
        </div>
      )}
    </section>
  );
}
