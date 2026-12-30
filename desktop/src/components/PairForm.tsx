import { useEffect, useState, type FormEvent } from 'react';
import {
  DEFAULT_SERVER_URL,
  extractErrorMessage,
  validateHostName,
  validatePairingCode,
  validateServerUrl,
} from '../validation';

interface PairFormProps {
  paired: boolean;
  defaultServerUrl: string;
  onPair: (params: { serverUrl: string; code: string; hostName?: string }) => Promise<void>;
  onOpenWorkbench: () => void;
}

export function PairForm({
  paired,
  defaultServerUrl,
  onPair,
  onOpenWorkbench,
}: PairFormProps) {
  const [expanded, setExpanded] = useState(!paired);
  const [code, setCode] = useState('');
  const [serverUrl, setServerUrl] = useState(defaultServerUrl || DEFAULT_SERVER_URL);
  const [hostName, setHostName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setServerUrl(defaultServerUrl || DEFAULT_SERVER_URL);
  }, [defaultServerUrl]);

  useEffect(() => {
    if (!paired) {
      setExpanded(true);
    }
  }, [paired]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const codeCheck = validatePairingCode(code);
    if (!codeCheck.ok) {
      setError(codeCheck.error);
      return;
    }

    const urlCheck = validateServerUrl(serverUrl);
    if (!urlCheck.ok) {
      setError(urlCheck.error);
      return;
    }

    const hostCheck = validateHostName(hostName);
    if (!hostCheck.ok) {
      setError(hostCheck.error);
      return;
    }

    setSubmitting(true);
    try {
      await onPair({
        serverUrl: urlCheck.value,
        code: codeCheck.value,
        hostName: hostCheck.value,
      });
      setCode('');
      setHostName('');
      setSuccessMsg('配对成功，本地节点已自动启动。');
      setExpanded(false);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (paired && !expanded) {
    return (
      <section className="card" aria-label="设备配对">
        {successMsg && (
          <div className="alert alert-success" role="status">
            <span>{successMsg}</span>
            <button type="button" className="btn btn-sm btn-primary" onClick={onOpenWorkbench}>
              打开工作台
            </button>
          </div>
        )}
        <div className="paired-collapsed">
          <div>
            <h2 className="card-title">设备配对</h2>
            <p className="card-subtitle">当前设备已完成绑定；如需切换账号或服务器可重新配对。</p>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setSuccessMsg(null);
              setError(null);
              setExpanded(true);
            }}
          >
            重新配对
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="card" aria-label="设备配对">
      <div className="card-header">
        <div>
          <h2 className="card-title">{paired ? '重新绑定这台电脑' : '绑定这台电脑'}</h2>
          <p className="card-subtitle">
            在工作台「节点管理 → 添加设备」获取 8 位配对码，提交后会自动启动本地节点。
          </p>
        </div>
        {paired && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={submitting}
            onClick={() => {
              setError(null);
              setExpanded(false);
            }}
          >
            收起
          </button>
        )}
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">8 位配对码</span>
            <input
              type="text"
              name="pairingCode"
              className="input input-code"
              placeholder="例如 A1B2C3D4"
              autoComplete="off"
              spellCheck={false}
              maxLength={32}
              value={code}
              disabled={submitting}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>

          <label className="field">
            <span className="field-label">设备名称（选填）</span>
            <input
              type="text"
              name="hostName"
              className="input"
              placeholder="例如 办公室 MacBook"
              maxLength={64}
              value={hostName}
              disabled={submitting}
              onChange={(e) => setHostName(e.target.value)}
            />
          </label>

          <label className="field field-full">
            <span className="field-label">服务器地址</span>
            <input
              type="url"
              name="pairServerUrl"
              className="input mono"
              placeholder={DEFAULT_SERVER_URL}
              autoComplete="off"
              spellCheck={false}
              value={serverUrl}
              disabled={submitting}
              onChange={(e) => setServerUrl(e.target.value)}
            />
          </label>
        </div>

        <div className="action-row" style={{ marginTop: 14 }}>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? '正在配对并启动…' : '完成绑定并启动'}
          </button>
          <span className="inline-note">配对码仅用于本次校验，不会保存在本地</span>
        </div>
      </form>
    </section>
  );
}
