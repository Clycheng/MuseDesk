import { useState } from 'react';
import type { UpdateCheckResult } from '../api';

interface UpdateBannerProps {
  updateInfo: UpdateCheckResult | null;
  showUpToDate: boolean;
  updateError: string | null;
  checking: boolean;
  onRetryCheck: () => void;
  onOpenExternalUrl: (url: string) => void;
  onDismiss: () => void;
}

export function UpdateBanner({
  updateInfo,
  showUpToDate,
  updateError,
  checking,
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

  return (
    <section className="update-banner" aria-label="版本更新提示">
      <div className="card-header" style={{ marginBottom: 8 }}>
        <div className="engine-title-row">
          <strong className="card-title">
            发现新版本 v{updateInfo.latestVersion}（当前 v{updateInfo.currentVersion}）
          </strong>
          <span className="meta-pill">
            {updateInfo.signed ? '已签名更新包' : '测试版未签名 · 建议核对 SHA256'}
          </span>
        </div>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
          稍后再说
        </button>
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

      <div className="action-row" style={{ marginTop: 10 }}>
        {updateInfo.downloadUrl && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => onOpenExternalUrl(updateInfo.downloadUrl!)}
          >
            下载安装包
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onOpenExternalUrl(updateInfo.releaseUrl)}
        >
          查看发布页
        </button>
      </div>
    </section>
  );
}
