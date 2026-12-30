import { useEffect, useState } from 'react';
import { desktopApi, type NodeStatusSnapshot, STATUS_LABELS } from './api';

export function App() {
  const [status, setStatus] = useState<NodeStatusSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    desktopApi
      .getStatus()
      .then((snap) => {
        if (active) setStatus(snap);
      })
      .catch((err: unknown) => {
        if (active) setError(String(err));
      });

    const unlistenPromise = desktopApi.onStatusChange((snap) => {
      if (active) setStatus(snap);
    });

    return () => {
      active = false;
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24, maxWidth: 760, margin: '0 auto' }}>
      <h1>MuseDesk 节点控制台</h1>
      {error && <p style={{ color: '#c62828' }}>{error}</p>}
      {status ? (
        <section>
          <p>状态：{STATUS_LABELS[status.status]}</p>
          <p>数据目录：{status.musedeskHome}</p>
          <p>服务器：{status.serverUrl}</p>
          <button type="button" onClick={() => void desktopApi.openWorkbench()}>
            打开工作台
          </button>
        </section>
      ) : (
        <p>正在连接本地守护进程…</p>
      )}
    </main>
  );
}
