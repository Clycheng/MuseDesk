import {
  STATUS_LABELS,
  type NodeStatusSnapshot,
  type ServerHealthProbeResult,
} from '../api';
import { formatUptime } from '../validation';

interface StatusCardProps {
  status: NodeStatusSnapshot;
  busyAction: 'start' | 'stop' | 'restart' | 'workbench' | null;
  actionError: string | null;
  healthProbe: ServerHealthProbeResult | null;
  probingHealth: boolean;
  probeError: string | null;
  onProbeHealth: () => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onOpenWorkbench: () => void;
  onOpenLogs: () => void;
  onDismissError: () => void;
}

function getStatusDescription(status: NodeStatusSnapshot): string {
  switch (status.status) {
    case 'notPaired':
      return '这台电脑还没绑定到工作台，在下方填入 8 位配对码即可连上。';
    case 'starting':
      return '正在启动本地节点，请稍等几秒。';
    case 'running':
      return '本地节点已连上工作台，关闭窗口后会在系统托盘继续运行。';
    case 'externalRunning':
      return status.externalPid
        ? `检测到本机已有另一个 MuseDesk 节点在运行（PID ${status.externalPid}），桌面端不会强行关闭它，当前仅做只读监测。`
        : '检测到本机已有另一个 MuseDesk 节点在运行，桌面端不会强行关闭它，当前仅做只读监测。';
    case 'crashed':
      if (status.circuitBroken) {
        return '5 分钟内连续异常退出次数过多，已暂停自动重启。请查看日志排查后手动启动。';
      }
      if (status.retryInSecs != null) {
        return `节点意外退出，将在 ${status.retryInSecs} 秒后自动重试。`;
      }
      return '节点意外退出，请查看日志排查后手动启动。';
    case 'stopped':
      return '本地节点已停止，点击「启动节点」即可恢复连接。';
  }
}

export function StatusCard({
  status,
  busyAction,
  actionError,
  healthProbe,
  probingHealth,
  probeError,
  onProbeHealth,
  onStart,
  onStop,
  onRestart,
  onOpenWorkbench,
  onOpenLogs,
  onDismissError,
}: StatusCardProps) {
  const isBusy = busyAction !== null;
  const hostDisplay = status.hostName || status.hostId || '未绑定';
  const pidDisplay =
    status.status === 'externalRunning'
      ? status.externalPid
        ? `外部 PID ${status.externalPid}`
        : '外部进程运行中'
      : status.pid
        ? `PID ${status.pid} · 已运行 ${formatUptime(status.uptimeSecs)}`
        : '未运行';

  const canStart =
    status.paired && (status.status === 'stopped' || status.status === 'crashed');
  const canRestartOrStop =
    status.status === 'running' || status.status === 'starting';

  return (
    <section className="card" aria-label="本地节点状态">
      <div className="card-header">
        <h2 className="card-title">本地节点状态</h2>
        <span className={`status-badge status-${status.status}`}>
          <span className="status-dot" aria-hidden="true" />
          {STATUS_LABELS[status.status]}
        </span>
      </div>

      <p className="status-summary">{getStatusDescription(status)}</p>

      {status.lastError && (
        <div className="alert alert-error" role="alert">
          <span>最近异常：{status.lastError}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenLogs}>
            查看日志
          </button>
        </div>
      )}

      {actionError && (
        <div className="alert alert-error" role="alert">
          <span>{actionError}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onDismissError}>
            知道了
          </button>
        </div>
      )}

      <div className="info-grid">
        <div className="info-item">
          <span className="info-label">当前设备</span>
          <span className="info-value" title={hostDisplay}>
            {hostDisplay}
          </span>
        </div>
        <div className="info-item">
          <span className="info-label">进程状态</span>
          <span className="info-value mono" title={pidDisplay}>
            {pidDisplay}
          </span>
        </div>
        <div className="info-item">
          <span className="info-label">服务器地址</span>
          <span className="info-value mono" title={status.serverUrl}>
            {status.serverUrl}
          </span>
        </div>
        <div className="info-item">
          <span className="info-label">数据目录</span>
          <span className="info-value mono" title={status.musedeskHome}>
            {status.musedeskHome}
          </span>
        </div>
      </div>

      <div className="probe-row" aria-label="服务端连通状态">
        <span className={probeError || (healthProbe && !healthProbe.reachable) ? 'probe-err' : healthProbe?.reachable ? 'probe-ok' : 'inline-note'}>
          {probingHealth
            ? '正在检测服务器连通性…'
            : probeError
              ? `服务器连通检测失败：${probeError}`
              : healthProbe
                ? healthProbe.reachable
                  ? `✓ 服务器可达 · 延迟 ${healthProbe.latencyMs} ms`
                  : `✕ 服务器暂不可达${healthProbe.error ? `（${healthProbe.error}）` : healthProbe.statusCode ? `（HTTP ${healthProbe.statusCode}）` : ''}`
                : '尚未检测服务器连通状态'}
        </span>
        <button
          type="button"
          className="btn btn-sm"
          disabled={probingHealth}
          onClick={onProbeHealth}
        >
          {probingHealth ? '检测中…' : '测试连接'}
        </button>
      </div>

      <div className="action-row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={isBusy}
          onClick={onOpenWorkbench}
        >
          {busyAction === 'workbench' ? '正在打开…' : '打开工作台'}
        </button>

        {canStart && (
          <button
            type="button"
            className="btn"
            disabled={isBusy}
            onClick={onStart}
          >
            {busyAction === 'start' ? '启动中…' : '启动节点'}
          </button>
        )}

        {canRestartOrStop && (
          <>
            <button
              type="button"
              className="btn"
              disabled={isBusy}
              onClick={onRestart}
            >
              {busyAction === 'restart' ? '重启中…' : '重启节点'}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={isBusy}
              onClick={onStop}
            >
              {busyAction === 'stop' ? '停止中…' : '停止'}
            </button>
          </>
        )}

        {status.status === 'crashed' && !status.lastError && (
          <button type="button" className="btn" onClick={onOpenLogs}>
            查看日志
          </button>
        )}

        {status.status === 'externalRunning' && (
          <span className="inline-note">由外部终端或旧进程托管，此处不提供启停</span>
        )}
      </div>
    </section>
  );
}
