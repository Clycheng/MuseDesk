import { useState } from 'react';
import type {
  ApiEnginesSummary,
  EngineMutationResult,
  PublicApiEngine,
  UpsertApiEngineInput,
} from '../api';
import { extractErrorMessage } from '../validation';
import { EngineForm } from './EngineForm';

interface EnginesPanelProps {
  summary: ApiEnginesSummary;
  editorOpen: boolean;
  onEditorOpenChange: (open: boolean) => void;
  onUpsert: (input: UpsertApiEngineInput) => Promise<EngineMutationResult>;
  onDelete: (id: string) => Promise<EngineMutationResult>;
}

export function EnginesPanel({
  summary,
  editorOpen,
  onEditorOpenChange,
  onUpsert,
  onDelete,
}: EnginesPanelProps) {
  const [editing, setEditing] = useState<PublicApiEngine | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'warn' | 'error'; text: string } | null>(
    null,
  );

  function showMutationFeedback(result: EngineMutationResult) {
    if (result.reloadAction === 'restart_failed') {
      setFeedback({ kind: 'error', text: result.reloadMessage });
    } else if (result.reloadAction === 'external_restart_required') {
      setFeedback({ kind: 'warn', text: result.reloadMessage });
    } else {
      setFeedback({ kind: 'success', text: result.reloadMessage || '模型配置已保存' });
    }
  }

  async function handleFormSubmit(input: UpsertApiEngineInput) {
    const result = await onUpsert(input);
    showMutationFeedback(result);
    setEditing(null);
    onEditorOpenChange(false);
  }

  async function handleToggleEnabled(engine: PublicApiEngine) {
    setBusyId(engine.id);
    setFeedback(null);
    try {
      const result = await onUpsert({
        id: engine.id,
        displayName: engine.displayName,
        kind: engine.kind === 'api_anthropic' ? 'api_anthropic' : 'api_openai',
        provider: engine.provider,
        baseUrl: engine.baseUrl,
        model: engine.model,
        contextWindow: engine.contextWindow,
        accentColor: engine.accentColor,
        enabled: !engine.enabled,
        enableTools: engine.enableTools,
      });
      showMutationFeedback(result);
    } catch (err: unknown) {
      setFeedback({ kind: 'error', text: extractErrorMessage(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete(id: string) {
    setBusyId(id);
    setFeedback(null);
    try {
      const result = await onDelete(id);
      setConfirmDeleteId(null);
      if (editing?.id === id) {
        setEditing(null);
        onEditorOpenChange(false);
      }
      showMutationFeedback(result);
    } catch (err: unknown) {
      setFeedback({ kind: 'error', text: extractErrorMessage(err) });
    } finally {
      setBusyId(null);
    }
  }

  const showForm = editorOpen || editing !== null;

  return (
    <section id="section-engines" className="card" aria-label="模型 API Key 配置">
      <div className="card-header">
        <div>
          <h2 className="card-title">模型 API Key（纯 API 引擎）</h2>
          <p className="card-subtitle">
            配好 1 个模型，自己用和邀请朋友都能直接对话；受邀朋友只走纯 API，不接触本机命令行。
          </p>
        </div>
        <div className="action-row">
          <span
            className={`status-badge ${summary.readyCount > 0 ? 'status-running' : 'status-notPaired'}`}
          >
            <span className="status-dot" aria-hidden="true" />
            {summary.readyCount > 0 ? `${summary.readyCount} 个就绪` : '未配置'}
          </span>
          {!showForm && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                setEditing(null);
                setFeedback(null);
                onEditorOpenChange(true);
              }}
            >
              添加模型
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`alert ${
            feedback.kind === 'error'
              ? 'alert-error'
              : feedback.kind === 'warn'
                ? 'alert-warn'
                : 'alert-success'
          }`}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          <span className="alert-text">{feedback.text}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setFeedback(null)}
          >
            知道了
          </button>
        </div>
      )}

      {summary.engines.length === 0 ? (
        <div className="empty-box">
          暂未配置纯 API 模型。点击「添加模型」选 DeepSeek / Kimi / 通义千问或本地 Ollama。
        </div>
      ) : (
        <div className="engine-list">
          {summary.engines.map((engine) => {
            const isBusy = busyId === engine.id;
            const keyLabel = engine.envVarMissing
              ? '环境变量缺失'
              : engine.hasApiKey
                ? engine.apiKeyPreview || '已配置 Key'
                : '免 Key（本地）';
            return (
              <div key={engine.id} className="engine-item">
                <div className="engine-main">
                  <div className="engine-title-row">
                    <span
                      className="accent-dot"
                      style={{ background: engine.accentColor || '#0055e5' }}
                    />
                    <span className="engine-name">{engine.displayName}</span>
                    <span className="meta-pill mono">{engine.id}</span>
                    <span className="meta-pill mono">{keyLabel}</span>
                    {!engine.enabled && <span className="meta-pill">已停用</span>}
                  </div>
                  <div className="engine-meta mono" title={`${engine.model} · ${engine.baseUrl}`}>
                    {engine.model} · {engine.baseUrl}
                  </div>
                </div>

                <div className="action-row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isBusy}
                    onClick={() => void handleToggleEnabled(engine)}
                  >
                    {engine.enabled ? '停用' : '启用'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isBusy}
                    onClick={() => {
                      setConfirmDeleteId(null);
                      setFeedback(null);
                      setEditing(engine);
                      onEditorOpenChange(true);
                    }}
                  >
                    编辑
                  </button>
                  {confirmDeleteId === engine.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={isBusy}
                        onClick={() => void handleConfirmDelete(engine.id)}
                      >
                        {isBusy ? '删除中…' : '确认删除'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={isBusy}
                      onClick={() => setConfirmDeleteId(engine.id)}
                    >
                      删除
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {summary.otherEngineCount > 0 && (
        <p className="inline-note" style={{ margin: '10px 0 0' }}>
          本机另有 {summary.otherEngineCount} 个非纯 API 引擎配置（如 CLI 引擎），保存时会自动保留不会覆盖。
        </p>
      )}

      {showForm && (
        <EngineForm
          key={editing ? `edit-${editing.id}` : 'create-new'}
          editing={editing}
          existingIds={summary.engines.map((e) => e.id)}
          onSubmit={handleFormSubmit}
          onCancel={() => {
            setEditing(null);
            onEditorOpenChange(false);
          }}
        />
      )}
    </section>
  );
}
