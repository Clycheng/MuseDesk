import { useState } from 'react';
import type { LocalTenantsSummary, NodeStatusSnapshot } from '../api';
import { formatBytes, formatModifiedTime } from '../enginePresets';
import { extractErrorMessage } from '../validation';

interface CollabCardProps {
  status: NodeStatusSnapshot;
  readyEngineCount: number;
  tenants: LocalTenantsSummary;
  onRefreshTenants: () => Promise<void>;
  onOpenWorkbench: () => void;
  onOpenEngineSetup: () => void;
}

export function CollabCard({
  status,
  readyEngineCount,
  tenants,
  onRefreshTenants,
  onOpenWorkbench,
  onOpenEngineSetup,
}: CollabCardProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nodeOnline = status.status === 'running' || status.status === 'externalRunning';
  const engineReady = readyEngineCount > 0;
  const collabReady = nodeOnline && engineReady;

  async function handleRefresh() {
    setError(null);
    setRefreshing(true);
    try {
      await onRefreshTenants();
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section id="section-collab" className="card" aria-label="零知情隔离协作与建空间">
      <div className="card-header">
        <div>
          <h2 className="card-title">邀请朋友用这台电脑 &amp; 3 秒建空间</h2>
          <p className="card-subtitle">
            采用方案 A1 零知情隔离：受邀成员拥有独立空白工作台与独立数据目录，0 本机命令行权限。
          </p>
        </div>
        <span className={`status-badge ${collabReady ? 'status-running' : 'status-notPaired'}`}>
          <span className="status-dot" aria-hidden="true" />
          {collabReady ? '可邀请协作' : '待完成前置'}
        </span>
      </div>

      <div className="readiness-grid">
        <div className={`readiness-pill ${nodeOnline ? 'readiness-pill-ok' : 'readiness-pill-warn'}`}>
          <div className="readiness-title">{nodeOnline ? '✓ 本地节点在线' : '○ 节点未在线'}</div>
          <div className="readiness-sub">
            {nodeOnline ? '可稳定中转受邀成员对话' : '请先完成配对并启动节点'}
          </div>
        </div>

        <div
          className={`readiness-pill ${engineReady ? 'readiness-pill-ok' : 'readiness-pill-warn'}`}
        >
          <div className="readiness-title">
            {engineReady ? `✓ ${readyEngineCount} 个纯 API 模型` : '○ 缺少纯 API 模型'}
          </div>
          <div className="readiness-sub">
            {engineReady ? '受邀成员仅调用这些纯 API 引擎' : '方案 A1 要求至少配 1 个纯 API Key'}
          </div>
        </div>

        <div className="readiness-pill readiness-pill-ok">
          <div className="readiness-title">✓ 方案 A1 硬隔离</div>
          <div className="readiness-sub">物理分库 · 禁 CLI · 0 宿主隐私泄露</div>
        </div>
      </div>

      <div className="action-row">
        <button type="button" className="btn btn-primary" onClick={onOpenWorkbench}>
          去工作台邀请朋友
        </button>
        <button type="button" className="btn" onClick={onOpenWorkbench}>
          3 秒新建空间
        </button>
        {!engineReady && (
          <button type="button" className="btn" onClick={onOpenEngineSetup}>
            先配模型 Key
          </button>
        )}
      </div>

      <div className="collab-guide">
        <strong>工作台 2 步直达：</strong>
        ① 点击「邀请朋友」在工作台团队管理页生成链接并设每日额度（撤权清空数据也在同一页）；
        ② 点击工作台左侧「+ 新建空间」即可 3 秒开出新工作区。
      </div>

      <div className="tenant-box">
        <div className="tenant-head">
          <div>
            <div className="setting-label">
              本机隔离租户目录（只读）· {tenants.totalCount} 个租户 · 共{' '}
              {formatBytes(tenants.totalBytes)}
            </div>
            <div className="setting-hint">
              仅统计目录体积与活跃时间，绝不打开或读取任何租户数据库与聊天记录。
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            {refreshing ? '刷新中…' : '刷新'}
          </button>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            <span className="alert-text">{error}</span>
          </div>
        )}

        {tenants.tenants.length === 0 ? (
          <div className="empty-box">
            暂未检测到受邀成员隔离目录。邀请朋友首次发起对话后，系统会自动建立独立沙箱。
          </div>
        ) : (
          <div className="tenant-list">
            {tenants.tenants.map((tenant) => (
              <div key={tenant.tenantId} className="tenant-row">
                <div className="engine-title-row">
                  <span className="mono" style={{ fontWeight: 600 }}>
                    {tenant.tenantId}
                  </span>
                  <span className="meta-pill">
                    {tenant.hasDatabase ? '独立库已建立' : '初始化中'}
                  </span>
                </div>
                <span className="inline-note mono">
                  {tenant.fileCount} 文件 · {formatBytes(tenant.sizeBytes)} · 更新{' '}
                  {formatModifiedTime(tenant.lastModifiedMs)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
