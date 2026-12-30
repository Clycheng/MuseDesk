import { useState } from 'react';

interface UnsignedGuideCardProps {
  platform: string;
}

type GuideOs = 'macos' | 'windows';

function defaultOs(platform: string): GuideOs {
  return platform.toLowerCase().includes('win') ? 'windows' : 'macos';
}

export function UnsignedGuideCard({ platform }: UnsignedGuideCardProps) {
  const [open, setOpen] = useState(false);
  const [osTab, setOsTab] = useState<GuideOs>(() => defaultOs(platform));

  return (
    <section className="card" aria-label="首次安装系统放行说明">
      <div className="card-header" style={{ marginBottom: open ? 10 : 0 }}>
        <div>
          <h2 className="card-title">首次打开遇到系统拦截？2 步放行</h2>
          <p className="card-subtitle">
            测试版安装包暂未接入商业签名证书，首次运行系统会弹出安全提醒，放行一次即可。
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          {open ? '收起说明' : '查看 2 步放行'}
        </button>
      </div>

      {open && (
        <div>
          <div className="tab-group" role="tablist" aria-label="操作系统放行步骤">
            <button
              type="button"
              role="tab"
              aria-selected={osTab === 'macos'}
              className={`tab-btn ${osTab === 'macos' ? 'active' : ''}`}
              onClick={() => setOsTab('macos')}
            >
              macOS 放行
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={osTab === 'windows'}
              className={`tab-btn ${osTab === 'windows' ? 'active' : ''}`}
              onClick={() => setOsTab('windows')}
            >
              Windows 放行
            </button>
          </div>

          {osTab === 'macos' ? (
            <ol className="guide-steps">
              <li>
                把 MuseDesk 拖入「应用程序」后，若弹出「无法验证开发者」提示，先点
                <strong>「取消」</strong>。
              </li>
              <li>
                打开<strong>「系统设置 → 隐私与安全性」</strong>，拉到底部找到 MuseDesk 点击
                <strong>「仍要打开」</strong>（或在应用图标上<strong>右键 → 打开</strong>
                ），之后启动不再拦截。
              </li>
            </ol>
          ) : (
            <ol className="guide-steps">
              <li>
                双击安装包若弹出蓝色「Windows 已保护你的电脑（SmartScreen）」窗口，点击左侧
                <strong>「更多信息」</strong>。
              </li>
              <li>
                点击下方出现的<strong>「仍要运行」</strong>继续安装，完成后即可正常启动。
              </li>
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
