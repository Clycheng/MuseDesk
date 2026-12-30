export const HANDOFF_MARKER = '[[MUSEDESK_HANDOFF]]';
export const RESCUE_MARKER = '[[MUSEDESK_RESCUE]]';

export function isHandoffDividerMessage(text?: string): boolean {
  if (!text) return false;
  const trimmed = text.trimStart();
  return trimmed.startsWith(HANDOFF_MARKER) || trimmed.startsWith(RESCUE_MARKER);
}

export interface ParsedHandoffPayload {
  kind: 'handoff' | 'rescue';
  fromEpoch?: number;
  toEpoch?: number;
  beforePercent?: number;
  afterPercent?: number;
  engine?: string;
  reason?: string;
  carriedTotal?: number;
  counts: {
    constraint: number;
    decision: number;
    dead_end: number;
    working_set: number;
    fact: number;
    cursor: number;
  };
  summaryText: string;
  rawFallback?: string;
}

function toOptionalNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

export function parseHandoffMessage(text: string): ParsedHandoffPayload {
  const trimmed = text.trim();
  const isRescue = trimmed.startsWith(RESCUE_MARKER);
  const marker = isRescue ? RESCUE_MARKER : trimmed.startsWith(HANDOFF_MARKER) ? HANDOFF_MARKER : '';
  const body = marker ? trimmed.slice(marker.length).trim() : trimmed;

  const emptyCounts = {
    constraint: 0,
    decision: 0,
    dead_end: 0,
    working_set: 0,
    fact: 0,
    cursor: 0,
  };

  if (!body) {
    return {
      kind: isRescue ? 'rescue' : 'handoff',
      counts: emptyCounts,
      summaryText: '',
    };
  }

  try {
    const data = JSON.parse(body) as Record<string, unknown>;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const countsObj =
        data.counts && typeof data.counts === 'object' && !Array.isArray(data.counts)
          ? (data.counts as Record<string, unknown>)
          : {};

      const counts = {
        constraint:
          toOptionalNum(countsObj.constraint) ??
          toOptionalNum(data.constraintCount) ??
          toOptionalNum(data.constraints) ??
          toOptionalNum(data.lockedCount) ??
          0,
        decision:
          toOptionalNum(countsObj.decision) ??
          toOptionalNum(data.decisionCount) ??
          toOptionalNum(data.decisions) ??
          0,
        dead_end:
          toOptionalNum(countsObj.dead_end) ??
          toOptionalNum(countsObj.deadEnd) ??
          toOptionalNum(data.deadEndCount) ??
          toOptionalNum(data.deadEnds) ??
          0,
        working_set:
          toOptionalNum(countsObj.working_set) ??
          toOptionalNum(countsObj.workingSet) ??
          toOptionalNum(data.workingSetCount) ??
          toOptionalNum(data.hotFiles) ??
          toOptionalNum(data.files) ??
          0,
        fact: toOptionalNum(countsObj.fact) ?? toOptionalNum(data.factCount) ?? 0,
        cursor: toOptionalNum(countsObj.cursor) ?? toOptionalNum(data.cursorCount) ?? 0,
      };

      const toEpoch =
        toOptionalNum(data.toEpoch) ??
        toOptionalNum(data.epochNum) ??
        toOptionalNum(data.newEpoch) ??
        toOptionalNum(data.epoch);
      const fromEpoch =
        toOptionalNum(data.fromEpoch) ??
        toOptionalNum(data.prevEpoch) ??
        toOptionalNum(data.oldEpoch) ??
        (toEpoch !== undefined && toEpoch > 1 ? toEpoch - 1 : undefined);

      const beforePercent =
        toOptionalNum(data.beforePercent) ??
        toOptionalNum(data.fromPercent) ??
        toOptionalNum(data.prevPercent) ??
        toOptionalNum(data.contextPercentBefore) ??
        toOptionalNum(data.contextPercent);
      const afterPercent =
        toOptionalNum(data.afterPercent) ??
        toOptionalNum(data.toPercent) ??
        toOptionalNum(data.newPercent) ??
        toOptionalNum(data.contextPercentAfter);

      const carriedTotal =
        toOptionalNum(data.carriedCount) ??
        toOptionalNum(data.totalCarried) ??
        counts.constraint +
          counts.decision +
          counts.dead_end +
          counts.working_set +
          counts.fact +
          counts.cursor;

      let summaryText = '';
      if (typeof data.summaryText === 'string') summaryText = data.summaryText;
      else if (typeof data.summary === 'string') summaryText = data.summary;
      else if (typeof data.brief === 'string') summaryText = data.brief;
      else if (typeof data.message === 'string') summaryText = data.message;
      else if (Array.isArray(data.items)) {
        summaryText = data.items
          .map((item) => {
            if (typeof item === 'string') return `• ${item}`;
            if (item && typeof item === 'object' && 'content' in item) {
              return `• ${String((item as { content?: unknown }).content ?? '')}`;
            }
            return '';
          })
          .filter(Boolean)
          .join('\n');
      }

      return {
        kind: isRescue ? 'rescue' : 'handoff',
        fromEpoch,
        toEpoch,
        beforePercent,
        afterPercent,
        engine: typeof data.engine === 'string' ? data.engine : undefined,
        reason: typeof data.reason === 'string' ? data.reason : undefined,
        carriedTotal: carriedTotal || undefined,
        counts,
        summaryText: summaryText.trim(),
      };
    }
  } catch {
    // Graceful plain-text fallback
  }

  return {
    kind: isRescue ? 'rescue' : 'handoff',
    counts: emptyCounts,
    summaryText: body,
    rawFallback: body,
  };
}
