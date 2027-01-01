import {
  AUTO_COLLAPSE_CHAR_THRESHOLD,
  AUTO_COLLAPSE_MIN_DETAILS,
  countMessageChars,
  FENCE_ANY_LINE_RE,
  findAutoCollapseSplit,
  scanHiddenDetailRisks,
  TABLE_SEP_RE,
  walkLinesWithFenceState,
} from './messageDetailsHeuristics';

export { AUTO_COLLAPSE_CHAR_THRESHOLD, AUTO_COLLAPSE_MIN_DETAILS, scanHiddenDetailRisks };

export const DETAILS_MARKER = '<!--MUSEDESK_DETAILS-->';
export const SHORT_MESSAGE_THRESHOLD = 180;
export const SHORT_DETAILS_THRESHOLD = 60;

export interface MessageDetailsMetadata {
  charCount: number;
  hasTable: boolean;
  hasCode: boolean;
  hasFileLink: boolean;
}

export interface ParsedMessageDetails {
  summary: string;
  details: string;
  hasMarker: boolean;
  collapsible: boolean;
  isGeneratingDetails: boolean;
  meta: MessageDetailsMetadata;
  hiddenRisks: string[];
}

const EMPTY_META: MessageDetailsMetadata = { charCount: 0, hasTable: false, hasCode: false, hasFileLink: false };
const FILE_LINK_RE = /file:\/\/\/|\]\(file:\/\//i;

function findMarkerOutsideFences(lines: string[]): { markerIdx: number; endsInFence: boolean } {
  let markerIdx = -1;
  const { endsInFence } = walkLinesWithFenceState(lines, (line, idx) => {
    if (line.trim() === DETAILS_MARKER) {
      markerIdx = idx;
      return true;
    }
  });
  return { markerIdx, endsInFence };
}

function buildCollapsibleResult(
  rawSummary: string,
  rawDetails: string,
  hasMarker: boolean,
  streaming: boolean,
): ParsedMessageDetails {
  return {
    summary: rawSummary,
    details: rawDetails,
    hasMarker,
    collapsible: true,
    isGeneratingDetails: streaming,
    meta: {
      charCount: countMessageChars(rawDetails),
      hasTable: TABLE_SEP_RE.test(rawDetails),
      hasCode: FENCE_ANY_LINE_RE.test(rawDetails),
      hasFileLink: FILE_LINK_RE.test(rawDetails),
    },
    hiddenRisks: scanHiddenDetailRisks(rawSummary, rawDetails),
  };
}

export function parseMessageDetails(raw: string, streaming = false): ParsedMessageDetails {
  const normalized = (raw || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const { markerIdx, endsInFence } = findMarkerOutsideFences(lines);

  if (markerIdx === -1) {
    let summary = normalized;
    if (streaming && !endsInFence && lines.length > 0) {
      const lastTrimmed = lines[lines.length - 1].trimStart();
      if (lastTrimmed.length > 0 && lastTrimmed.length < DETAILS_MARKER.length && DETAILS_MARKER.startsWith(lastTrimmed)) {
        summary = lines.slice(0, -1).join('\n').trimEnd();
      }
      return { summary, details: '', hasMarker: false, collapsible: false, isGeneratingDetails: false, meta: EMPTY_META, hiddenRisks: [] };
    }
    if (!streaming) {
      const autoSplit = findAutoCollapseSplit(lines, normalized);
      if (autoSplit) return buildCollapsibleResult(autoSplit.summary, autoSplit.details, false, false);
    }
    return { summary, details: '', hasMarker: false, collapsible: false, isGeneratingDetails: false, meta: EMPTY_META, hiddenRisks: [] };
  }

  const rawSummary = lines.slice(0, markerIdx).join('\n').trim();
  const rawDetails = lines.slice(markerIdx + 1).join('\n').trim();
  const detailChars = countMessageChars(rawDetails);
  const totalChars = countMessageChars(rawSummary) + detailChars;

  if (!rawSummary) {
    return { summary: rawDetails, details: '', hasMarker: true, collapsible: false, isGeneratingDetails: false, meta: EMPTY_META, hiddenRisks: [] };
  }
  if (!streaming && (detailChars === 0 || (totalChars <= SHORT_MESSAGE_THRESHOLD && detailChars <= SHORT_DETAILS_THRESHOLD))) {
    const joined = rawDetails ? `${rawSummary}\n\n${rawDetails}` : rawSummary;
    return { summary: joined, details: '', hasMarker: true, collapsible: false, isGeneratingDetails: false, meta: EMPTY_META, hiddenRisks: [] };
  }
  return buildCollapsibleResult(rawSummary, rawDetails, true, streaming);
}

export function extractRulePinText(raw: string): string {
  const normalized = (raw || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const { markerIdx } = findMarkerOutsideFences(lines);
  if (markerIdx === -1) return normalized.trim();
  const summary = lines.slice(0, markerIdx).join('\n').trim();
  return summary || lines.slice(markerIdx + 1).join('\n').trim();
}
