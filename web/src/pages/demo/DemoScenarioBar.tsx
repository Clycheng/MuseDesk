import { Eye, FastForward, FileDiff, Pause, Play, RotateCcw, ShieldCheck } from 'lucide-react';
import type { DemoScenarioConfig, DemoScenarioId, DemoSpaceProfile } from './demoTypes';

export interface DemoScenarioBarProps {
  scenarios: DemoScenarioConfig[];
  activeScenarioId: DemoScenarioId;
  activeConfig: DemoScenarioConfig;
  playing: boolean;
  isPartialReplay: boolean;
  activeSpaceId: 'company' | 'personal';
  onSelectScenario: (id: DemoScenarioId) => void;
  onStartReplay: () => void;
  onTogglePause: () => void;
  onShowAllNow: () => void;
  onOpenDiff: () => void;
  onOpenPrototype: () => void;
  onSelectSpace: (id: 'company' | 'personal') => void;
  pick: (zh: string, en: string) => string;
}

export function DemoScenarioBar({
  scenarios,
  activeScenarioId,
  activeConfig,
  playing,
  isPartialReplay,
  activeSpaceId,
  onSelectScenario,
  onStartReplay,
  onTogglePause,
  onShowAllNow,
  onOpenDiff,
  onOpenPrototype,
  onSelectSpace,
  pick,
}: DemoScenarioBarProps) {
  return (
    <div className="shrink-0 border-b border-[var(--sep)] bg-[var(--surface)]/95 px-3 py-2 backdrop-blur-xl sm:px-5">
      <div
        role="tablist"
        aria-label={pick('选择 6 大真实体验剧本', 'Choose one of 6 interactive scenarios')}
        className="flex items-center gap-1.5 overflow-x-auto pb-1.5"
      >
        {scenarios.map((sc) => {
          const active = sc.id === activeScenarioId;
          return (
            <button
              key={sc.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`demo-scenario-tab-${sc.id}`}
              data-track={sc.trackId}
              onClick={() => onSelectScenario(sc.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? 'bg-[var(--accent)] text-white shadow-xs'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
              }`}
            >
              <span>{sc.tabLabel}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                  active ? 'bg-white/20 text-white' : 'bg-[var(--surface-solid)] text-[var(--ink-3)]'
                }`}
              >
                {sc.badge}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
        <p className="min-w-0 flex-1 truncate text-[12px] text-[var(--ink-2)]">{activeConfig.summary}</p>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {playing ? (
            <button
              type="button"
              data-testid="demo-pause-replay-btn"
              onClick={onTogglePause}
              className="inline-flex h-7.5 items-center gap-1 rounded-full bg-amber-500/15 px-3 text-[11.5px] font-semibold text-amber-700 dark:text-amber-300"
            >
              <Pause size={12} />
              <span>{pick('暂停回放', 'Pause')}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="demo-play-replay-btn"
              onClick={onStartReplay}
              className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 text-[11.5px] font-semibold text-[var(--accent)] hover:brightness-95"
            >
              {isPartialReplay ? <RotateCcw size={12} /> : <Play size={12} />}
              <span>{isPartialReplay ? pick('重新播放接力', 'Replay') : pick('一键播放接力', 'Play Relay')}</span>
            </button>
          )}

          {isPartialReplay && (
            <button
              type="button"
              data-testid="demo-show-all-btn"
              onClick={onShowAllNow}
              className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              <FastForward size={12} />
              <span>{pick('立即看完整结果', 'Show All')}</span>
            </button>
          )}

          {activeConfig.prototypeSpec && (
            <button
              type="button"
              data-testid="demo-open-prototype-btn"
              onClick={onOpenPrototype}
              className="inline-flex h-7.5 items-center gap-1 rounded-full bg-emerald-500/15 px-3 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300"
            >
              <Eye size={12} />
              <span>{pick('打开交互原型', 'Open Prototype')}</span>
            </button>
          )}

          {activeConfig.spaces && (
            <div className="inline-flex items-center gap-1 rounded-full bg-[var(--fill-2)] p-0.5">
              {activeConfig.spaces.map((sp: DemoSpaceProfile) => (
                <button
                  key={sp.id}
                  type="button"
                  data-testid={`demo-space-btn-${sp.id}`}
                  onClick={() => onSelectSpace(sp.id)}
                  className={`inline-flex h-6.5 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition ${
                    activeSpaceId === sp.id
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  <ShieldCheck size={11} />
                  <span>{sp.id === 'company' ? pick('公司空间', 'Company') : pick('个人空间', 'Personal')}</span>
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            data-testid="demo-open-diff-btn"
            onClick={onOpenDiff}
            className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <FileDiff size={12} className="text-[#34c759]" />
            <span>{pick('代码 Diff', 'Diff')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
