import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Check, ChevronDown, Loader2 } from 'lucide-react';
import type { WorkLogEntry } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import { aggregateSimpleWorkLogStages, type UIMode } from '@/lib/uiMode';
import { SimpleWorkLogView } from './WorkLogCardViews';
import { GeekWorkLogStepsList, summarizeStep } from './WorkLogGeekStepsList';

export interface WorkLogCardProps {
  entries: WorkLogEntry[];
  thought?: string;
  streaming?: boolean;
  hasFinalText?: boolean;
  defaultExpanded?: boolean;
  uiMode?: UIMode;
  onSwitchToGeek?: () => void;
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
    if (hasRunning && !hasFinalText) setExpanded(true);
    else if (!hasRunning && hasFinalText) setExpanded(false);
  }, [isSimple, hasRunning, hasFinalText, userToggled]);

  const aggregatedStages = useMemo(() => (isSimple ? aggregateSimpleWorkLogStages(entries) : []), [isSimple, entries]);
  const cleanThought = (thought || '').trim();
  if (entries.length === 0 && !cleanThought) return null;

  const toggleExpanded = () => {
    setUserToggled(true);
    setExpanded((v) => !v);
  };

  if (isSimple) {
    return (
      <SimpleWorkLogView
        entries={entries}
        aggregatedStages={aggregatedStages}
        hasRunning={hasRunning}
        failedCount={failedCount}
        expanded={expanded}
        pick={pick}
        onToggleExpand={toggleExpanded}
        onSwitchToGeek={onSwitchToGeek}
      />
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
        onClick={toggleExpanded}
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
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--ink-3)]">{activeTitle}</span>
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
            <GeekWorkLogStepsList
              entries={entries}
              cleanThought={cleanThought}
              expandedStepIds={expandedStepIds}
              pick={pick}
              onToggleStep={(id) => setExpandedStepIds((prev) => ({ ...prev, [id]: !prev[id] }))}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
