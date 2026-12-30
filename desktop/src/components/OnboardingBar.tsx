import { useState } from 'react';
import type { NodeStatusSnapshot } from '../api';

interface OnboardingBarProps {
  status: NodeStatusSnapshot;
  readyEngineCount: number;
  onJumpToPair: () => void;
  onStartNode: () => void;
  onOpenEngineSetup: () => void;
  onOpenWorkbench: () => void;
}

export function OnboardingBar({
  status,
  readyEngineCount,
  onJumpToPair,
  onStartNode,
  onOpenEngineSetup,
  onOpenWorkbench,
}: OnboardingBarProps) {
  const [expandedWhenReady, setExpandedWhenReady] = useState(false);

  const nodeOnline = status.status === 'running' || status.status === 'externalRunning';
  const isPaired = status.paired && status.status !== 'notPaired';
  const engineReady = readyEngineCount > 0;
  const allCoreReady = nodeOnline && engineReady;

  if (allCoreReady && !expandedWhenReady) {
    return (
      <section className="onboarding-ready" aria-label="首次启动引导">
        <span className="onboarding-ready-text">
          ✓ 这台电脑已就绪：本地节点在线 · {readyEngineCount} 个纯 API 模型可用，可直接建空间或邀请朋友。
        </span>
        <div className="action-row">
          <button type="button" className="btn btn-sm btn-primary" onClick={onOpenWorkbench}>
            去工作台
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setExpandedWhenReady(true)}
          >
            查看 3 步引导
          </button>
        </div>
      </section>
    );
  }

  const activeStep = !nodeOnline ? 1 : !engineReady ? 2 : 3;

  return (
    <section className="card" aria-label="首次启动引导">
      <div className="card-header">
        <div>
          <h2 className="card-title">60 秒上手引导</h2>
          <p className="card-subtitle">按顺序完成前两步，就能用自己的模型开空间或邀请朋友一起用。</p>
        </div>
        {allCoreReady && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setExpandedWhenReady(false)}
          >
            收起
          </button>
        )}
      </div>

      <div className="stepper-grid">
        <div
          className={`step-item ${nodeOnline ? 'step-item-done' : activeStep === 1 ? 'step-item-active' : ''}`}
        >
          <div>
            <div className="step-head">
              <span className="step-num">{nodeOnline ? '✓' : '1'}</span>
              <span>连接并启动节点</span>
            </div>
            <p className="step-desc">
              {nodeOnline
                ? '本地节点已在线运行。'
                : isPaired
                  ? '设备已绑定，启动本地节点即可连上工作台。'
                  : '在下方填入工作台 8 位配对码，绑定后自动启动。'}
            </p>
          </div>
          {!nodeOnline && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={isPaired ? onStartNode : onJumpToPair}
            >
              {isPaired ? '启动节点' : '去填配对码'}
            </button>
          )}
        </div>

        <div
          className={`step-item ${engineReady ? 'step-item-done' : activeStep === 2 ? 'step-item-active' : ''}`}
        >
          <div>
            <div className="step-head">
              <span className="step-num">{engineReady ? '✓' : '2'}</span>
              <span>配 1 个模型 API Key</span>
            </div>
            <p className="step-desc">
              {engineReady
                ? `已配置 ${readyEngineCount} 个纯 API 模型，随时可用。`
                : '选 DeepSeek / Kimi / 通义千问等预设填 Key，1 分钟搞定。'}
            </p>
          </div>
          {!engineReady && (
            <button
              type="button"
              className={`btn btn-sm ${activeStep === 2 ? 'btn-primary' : ''}`}
              onClick={onOpenEngineSetup}
            >
              配置 API Key
            </button>
          )}
        </div>

        <div className={`step-item ${activeStep === 3 ? 'step-item-active' : ''}`}>
          <div>
            <div className="step-head">
              <span className="step-num">3</span>
              <span>建空间或邀朋友</span>
            </div>
            <p className="step-desc">
              打开工作台 3 秒新建空间，或生成邀请链接让朋友在独立沙箱里用这台电脑的 AI。
            </p>
          </div>
          <button
            type="button"
            className={`btn btn-sm ${activeStep === 3 ? 'btn-primary' : ''}`}
            onClick={onOpenWorkbench}
          >
            打开工作台
          </button>
        </div>
      </div>
    </section>
  );
}
