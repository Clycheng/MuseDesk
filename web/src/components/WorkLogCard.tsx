import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  Cog,
  FilePenLine,
  FileSearch,
  Globe,
  Layers,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
} from 'lucide-react';
import type { WorkLogEntry } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import {
  aggregateSimpleWorkLogStages,
  translateWorkLogStep,
  type UIMode,
  type WorkLogStageKey,
} from '@/lib/uiMode';

interface WorkLogCardProps {
  entries: WorkLogEntry[];
  thought?: string;
  streaming?: boolean;
  hasFinalText?: boolean;
  defaultExpanded?: boolean;
  uiMode?: UIMode;
  onSwitchToGeek?: () => void;
}

function StageIcon({ stageKey }: { stageKey: WorkLogStageKey }) {
  switch (stageKey) {
    case 'read':
      return <FileSearch size={12} className="shrink-0 text-[var(--ink-3)]" />;
    case 'edit':
      return <FilePenLine size={12} className="shrink-0 text-[var(--ink-3)]" />;
    case 'automate':
      return <Cog size={12} className="shrink-0 text-[var(--ink-3)]" />;
    case 'web':
      return <Globe size={12} className="shrink-0 text-[var(--ink-3)]" />;
    case 'skill':
      return <Sparkles size={12} className="shrink-0 text-[var(--ink-3)]" />;
    case 'relay':
      return <Send size={12} className="shrink-0 text-[var(--ink-3)]" />;
    case 'admin_read':
      return <Users size={12} className="shrink-0 text-[var(--ink-3)]" />;
    case 'admin_plan':
      return <ShieldCheck size={12} className="shrink-0 text-[var(--ink-3)]" />;
    default:
      return <Layers size={12} className="shrink-0 text-[var(--ink-3)]" />;
  }
}

function summarizeStep(entry: WorkLogEntry): { label: string; detail: string } {
  const raw = (entry.summary || entry.name || '').trim();
  const singleLine = raw.replace(/\s+/g, ' ');
  if (!singleLine) return { label: '执行操作', detail: '' };

  if (singleLine.length <= 64) {
    return { label: singleLine, detail: '' };
  }
  const short = `${singleLine.slice(0, 62)}…`;
  return { label: short, detail: raw };
}

export function parseLegacySteps(steps?: string): WorkLogEntry[] {
  const raw = (steps || '').trim();
  if (!raw) return [];
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((x) => x && typeof x === 'object')
          .map((x, i) => ({
            id: String(x.id || `step_${i}`),
            name: String(x.name || ''),
            summary: String(x.summary || x.name || ''),
            status: x.status === 'failed' ? 'failed' : x.status === 'running' ? 'running' : 'done',
            ts: typeof x.ts === 'number' ? x.ts : undefined,
          }));
      }
    } catch {
      // fall back to single string
    }
  }
  return [{ id: 'legacy_0', name: 'tool', summary: raw, status: 'done' }];
}

export function WorkLogCard({
  entries,
  thought,
  streaming = false,
  hasFinalText = false,
  defaultExpanded = false,
  uiMode = 'geek',
  onSwitchToGeek,
}: WorkLogCardProps) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const hasRunning = streaming || entries.some((e) => e.status === 'running');
  const failedCount = entries.filter((e) => e.status === 'failed').length;
  const [expanded, setExpanded] = useState(defaultExpanded ? true : isSimple ? false : hasRunning);
  const [userToggled, setUserToggled] = useState(Boolean(defaultExpanded));
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});
  const prevIsSimpleRef = useRef(isSimple);

  // Collapse immediately when switching into Simple mode so large raw logs never linger
  useEffect(() => {
    if (prevIsSimpleRef.current !== isSimple) {
      prevIsSimpleRef.current = isSimple;
      if (isSimple) {
        setExpanded(false);
        setUserToggled(false);
      }
    }
  }, [isSimple]);

  // Auto-open while working in Geek mode; gently collapse once reply text arrives unless user manually opened it
  useEffect(() => {
    if (isSimple || userToggled) return;
    if (hasRunning && !hasFinalText) {
      setExpanded(true);
    } else if (!hasRunning && hasFinalText) {
      setExpanded(false);
    }
  }, [isSimple, hasRunning, hasFinalText, userToggled]);

  const aggregatedStages = useMemo(
    () => (isSimple ? aggregateSimpleWorkLogStages(entries) : []),
    [isSimple, entries],
  );

  const cleanThought = (thought || '').trim();
  if (entries.length === 0 && !cleanThought) return null;

  if (isSimple) {
    const activeEntry = [...entries].reverse().find((e) => e.status === 'running') ?? entries[entries.length - 1];
    const currentStage = activeEntry ? translateWorkLogStep(activeEntry) : null;
    const simpleHeaderText =
      entries.length === 0
        ? hasRunning
          ? pick('正在整理思路…', 'Thinking through your request…')
          : pick('已整理思路', 'Finished thinking')
        : hasRunning
          ? pick(`正在${currentStage?.labelZh ?? '处理任务步骤'}…`, `${currentStage?.labelEn ?? 'Working on task'}…`)
          : failedCount > 0
            ? pick(`处理完成 · 有 ${failedCount} 步遇到异常`, `Done · ${failedCount} step(s) had issues`)
            : pick(
                `已处理完成 · 共 ${entries.length} 项操作`,
                entries.length === 1 ? 'Done · 1 action' : `Done · ${entries.length} actions`,
              );

    return (
      <div
        data-worklog-mode="simple"
        className="w-full max-w-[min(620px,85vw)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]/85 shadow-2xs backdrop-blur-xl"
      >
        <button
          type="button"
          onClick={() => {
            setUserToggled(true);
            setExpanded((v) => !v);
          }}
          aria-expanded={expanded}
          className="flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-[var(--fill-2)]/70"
        >
          {hasRunning ? (
            <Loader2 size={13} className="shrink-0 animate-spin text-[var(--accent)]" />
          ) : failedCount > 0 ? (
            <AlertCircle size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
          ) : (
            <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#34c759]/15 text-[#34c759]">
              <Check size={10} strokeWidth={3} />
            </span>
          )}

          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">
            {simpleHeaderText}
          </span>

          {hasRunning && entries.length > 0 && (
            <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--ink-3)]">
              {pick(`第 ${entries.length} 步`, `Step ${entries.length}`)}
            </span>
          )}

          <ChevronDown
            size={13}
            className={`shrink-0 text-[var(--ink-3)] transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
          />
        </button>

        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="overflow-hidden border-t border-[var(--sep)] bg-[var(--fill-2)]/40"
            >
              <div className="max-h-60 space-y-1.5 overflow-y-auto px-3 py-2.5">
                {entries.length === 0 ? (
                  <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                    {pick('当前为简洁模式，已隐藏原始思考日志。', 'Raw thinking logs are hidden in Simple mode.')}
                  </p>
                ) : (
                  aggregatedStages.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 rounded-xl px-1.5 py-1 text-xs"
                    >
                      <span className="shrink-0">
                        {item.status === 'running' ? (
                          <Loader2 size={12} className="animate-spin text-[var(--accent)]" />
                        ) : item.status === 'failed' ? (
                          <AlertCircle size={12} className="text-amber-600 dark:text-amber-400" />
                        ) : (
                          <Check size={12} strokeWidth={2.8} className="text-[#34c759]" />
                        )}
                      </span>
                      <StageIcon stageKey={item.stage.key} />
                      <span
                        className={`min-w-0 flex-1 truncate text-xs ${
                          item.status === 'running' ? 'font-medium text-[var(--ink)]' : 'text-[var(--ink-2)]'
                        }`}
                      >
                        {pick(item.stage.labelZh, item.stage.labelEn)}
                      </span>
                      {item.count > 1 && (
                        <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--ink-3)]">
                          ×{item.count}
                        </span>
                      )}
                      {item.status === 'failed' && (
                        <span className="shrink-0 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                          {pick('遇到异常', 'Issue')}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>

              {onSwitchToGeek && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)] bg-[var(--surface-solid)]/65 px-3 py-2 text-[11.5px]">
                  <span className="text-[var(--ink-3)]">
                    {pick('需要查看底层命令？', 'Need raw commands?')}
                  </span>
                  <button
                    type="button"
                    onClick={onSwitchToGeek}
                    className="inline-flex min-h-[28px] items-center gap-1 rounded-full px-2 font-semibold text-[var(--accent)] transition hover:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                  >
                    <span>{pick('切换到极客模式', 'Switch to Geek mode')}</span>
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  const activeStep = [...entries].reverse().find((e) => e.status === 'running') ?? entries[entries.length - 1];
  const activeTitle = activeStep ? summarizeStep(activeStep).label : pick('思考中…', 'Thinking…');

  const headerText = hasRunning
    ? entries.length > 0
      ? pick(`正在执行 · 第 ${entries.length} 步`, `Running · Step ${entries.length}`)
      : pick('正在思考…', 'Thinking…')
    : entries.length > 0
      ? failedCount > 0
        ? pick(`已执行 ${entries.length} 步（${failedCount} 步异常）`, `Ran ${entries.length} steps (${failedCount} failed)`)
        : pick(`已完成 ${entries.length} 个步骤`, `Completed ${entries.length} steps`)
      : pick('思考过程', 'Thinking');

  return (
    <div className="w-full max-w-[min(620px,85vw)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]/85 shadow-2xs backdrop-blur-xl">
      <button
        type="button"
        onClick={() => {
          setUserToggled(true);
          setExpanded((v) => !v);
        }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-[var(--fill-2)]/70"
      >
        {hasRunning ? (
          <Loader2 size={13} className="shrink-0 animate-spin text-[var(--accent)]" />
        ) : failedCount > 0 ? (
          <AlertCircle size={13} className="shrink-0 text-amber-500" />
        ) : (
          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#34c759]/15 text-[#34c759]">
            <Check size={10} strokeWidth={3} />
          </span>
        )}

        <span className="shrink-0 text-xs font-semibold text-[var(--ink)]">{headerText}</span>

        {!expanded && activeTitle && (
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--ink-3)]">
            {activeTitle}
          </span>
        )}
        {expanded && <span className="flex-1" />}

        <ChevronDown
          size={13}
          className={`shrink-0 text-[var(--ink-3)] transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="overflow-hidden border-t border-[var(--sep)] bg-[var(--fill-2)]/40"
          >
            <div className="max-h-64 space-y-1.5 overflow-y-auto px-3 py-2.5">
              {cleanThought && (
                <div className="rounded-xl bg-[var(--surface-solid)]/80 px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--ink-2)] ring-1 ring-black/4 dark:ring-white/6">
                  <div className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                    <Brain size={11} />
                    {pick('实时思考', 'Live Thinking')}
                  </div>
                  <div className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words">{cleanThought}</div>
                </div>
              )}

              {entries.map((entry, idx) => {
                const { label, detail } = summarizeStep(entry);
                const isStepOpen = Boolean(expandedStepIds[entry.id]);
                return (
                  <div
                    key={`${entry.id}-${idx}`}
                    className="flex items-start gap-2 rounded-xl px-1.5 py-1 text-xs transition hover:bg-[var(--surface-solid)]/60"
                  >
                    <span className="mt-0.5 shrink-0">
                      {entry.status === 'running' ? (
                        <Loader2 size={12} className="animate-spin text-[var(--accent)]" />
                      ) : entry.status === 'failed' ? (
                        <AlertCircle size={12} className="text-red-500" />
                      ) : (
                        <Check size={12} strokeWidth={2.8} className="text-[#34c759]" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <Terminal size={11} className="shrink-0 text-[var(--ink-3)]" />
                        <span
                          className={`min-w-0 flex-1 break-all font-mono text-[11.5px] leading-snug ${
                            entry.status === 'running' ? 'font-medium text-[var(--ink)]' : 'text-[var(--ink-2)]'
                          }`}
                        >
                          {isStepOpen && detail ? detail : label}
                        </span>
                        {detail && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedStepIds((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))
                            }
                            className="shrink-0 rounded-md bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                          >
                            {isStepOpen ? pick('收起', 'Hide') : pick('详情', 'Details')}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
