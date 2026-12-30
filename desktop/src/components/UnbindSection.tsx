import { useState, type FormEvent } from 'react';
import { extractErrorMessage } from '../validation';

interface UnbindSectionProps {
  isExternalRunning: boolean;
  onUnbind: (params: { archiveData: boolean; localOnly: boolean }) => Promise<void>;
}

export function UnbindSection({ isExternalRunning, onUnbind }: UnbindSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [archiveData, setArchiveData] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (isExternalRunning) {
      setError('检测到外部节点正在运行，请先停止外部节点后再解绑。');
      return;
    }
    if (!confirmed) {
      setError('请先勾选确认解绑本机节点');
      return;
    }

    setSubmitting(true);
    try {
      await onUnbind({ archiveData, localOnly });
      setExpanded(false);
      setArchiveData(false);
      setLocalOnly(false);
      setConfirmed(false);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section id="section-unbind" className="card" aria-label="解绑与切换账号">
      <div className="paired-collapsed">
        <div>
          <h2 className="card-title">切换账号 / 解绑本机节点</h2>
          <p className="card-subtitle">
            {isExternalRunning
              ? '当前由外部终端节点托管，为保护正在运行的进程，此处暂不可直接解绑。'
              : '无需命令行，解绑后可直接用新账号的 8 位配对码重新绑定这台电脑。'}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-danger"
          disabled={isExternalRunning || submitting}
          onClick={() => {
            setError(null);
            setConfirmed(false);
            setExpanded((prev) => !prev);
          }}
        >
          {expanded ? '收起' : '解绑换号'}
        </button>
      </div>

      {expanded && !isExternalRunning && (
        <form className="unbind-danger-box" onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="alert alert-error" role="alert">
              <span className="alert-text">{error}</span>
            </div>
          )}

          <div className="unbind-options">
            <label className="checkbox-label">
              <input
                type="checkbox"
                name="unbindArchiveData"
                checked={archiveData}
                disabled={submitting}
                onChange={(e) => setArchiveData(e.target.checked)}
              />
              <span>归档旧数据重新开始（把本地历史数据归档备份，不删除文件）</span>
            </label>

            <label className="checkbox-label">
              <input
                type="checkbox"
                name="unbindLocalOnly"
                checked={localOnly}
                disabled={submitting}
                onChange={(e) => setLocalOnly(e.target.checked)}
              />
              <span>离线仅清除本地绑定（无法连网或服务端已删除设备时勾选）</span>
            </label>
          </div>

          <div className="confirm-box">
            <label className="checkbox-label">
              <input
                type="checkbox"
                name="confirmUnbind"
                checked={confirmed}
                disabled={submitting}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span>
                我确认解绑本机当前账号（本地节点会先安全停止，解绑失败将自动恢复运行）
              </span>
            </label>
          </div>

          <div className="action-row" style={{ marginTop: 12 }}>
            <button type="submit" className="btn btn-danger" disabled={submitting}>
              {submitting ? '正在安全解绑…' : '确认解绑本机节点'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={submitting}
              onClick={() => {
                setError(null);
                setConfirmed(false);
                setExpanded(false);
              }}
            >
              取消
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
