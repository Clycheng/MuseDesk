export const DETAILS_MARKER = '<!--MUSEDESK_DETAILS-->';
export const SHORT_MESSAGE_THRESHOLD = 180;
export const SHORT_DETAILS_THRESHOLD = 60;
export const AUTO_COLLAPSE_CHAR_THRESHOLD = 220;
export const AUTO_COLLAPSE_MIN_DETAILS = 80;
const AUTO_COLLAPSE_MAX_SUMMARY_CHARS = 260;
const MAX_RISK_BADGES = 3;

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

const RISK_RULES: readonly { label: string; pattern: RegExp }[] = [
  { label: 'BLOCKED', pattern: /\bBLOCKED\b/i },
  { label: 'P0', pattern: /\bP0\b/i },
  { label: 'P1', pattern: /\bP1\b/i },
  { label: 'FAIL', pattern: /\bFAIL(?:ED)?\b/i },
  { label: '阻断', pattern: /阻断/ },
  { label: '打回', pattern: /打回/ },
  { label: '反对', pattern: /反对/ },
  { label: '风险', pattern: /风险/ },
  { label: '亏损', pattern: /亏损/ },
  { label: '报错', pattern: /报错/ },
  { label: '失败', pattern: /失败/ },
  { label: '删除', pattern: /删除/ },
];

const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/m;
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/;
const FENCE_ANY_LINE_RE = /^\s*(`{3,}|~{3,})/m;
const FILE_LINK_RE = /file:\/\/\/|\]\(file:\/\//i;
const HR_LINE_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const HEADING_LINE_RE = /^\s*#{2,4}\s+\S/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const BENIGN_ZERO_ZH_RE =
  /(?:\b0|零|无|没有|未发现|不存在)\s*(?:个|项|条|处)?\s*(?:errors?|warnings?|failures?|blockers?|阻断|打回|风险|报错|失败|亏损|反对|P0|P1)/gi;
const BENIGN_ZERO_EN_RE = /\b(?:no|zero|0)\s+(?:errors?|warnings?|failures?|blockers?|risks?)\b/gi;
const BENIGN_NEG_ZH_RE = /(?:不|未|勿|严禁|禁止|免于)\s*(?:阻断|打回|失败|报错|删除|亏损)/g;

function countChars(text: string): number {
  return Array.from(text.trim()).length;
}

function walkLinesWithFenceState(
  lines: string[],
  onOutsideLine?: (line: string, idx: number) => boolean | void,
): { endsInFence: boolean } {
  let fenceChar = '';
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!fenceChar) {
      const m = line.match(FENCE_OPEN_RE);
      if (m) {
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        continue;
      }
      if (onOutsideLine?.(line, i) === true) return { endsInFence: false };
    } else {
      const trimmed = line.trim();
      if (trimmed.length >= fenceLen && trimmed === fenceChar.repeat(trimmed.length)) {
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }
  return { endsInFence: Boolean(fenceChar) };
}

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

function stripCodeAndBenignPhrases(text: string): string {
  const outside: string[] = [];
  walkLinesWithFenceState(text.replace(/\r\n/g, '\n').split('\n'), (line) => {
    outside.push(line);
  });
  return outside
    .join('\n')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(BENIGN_ZERO_ZH_RE, ' ')
    .replace(BENIGN_ZERO_EN_RE, ' ')
    .replace(BENIGN_NEG_ZH_RE, ' ');
}

export function scanHiddenDetailRisks(summary: string, details: string): string[] {
  if (!details.trim()) return [];
  const cleanSummary = stripCodeAndBenignPhrases(summary);
  const cleanDetails = stripCodeAndBenignPhrases(details);
  const hits: string[] = [];
  for (const rule of RISK_RULES) {
    if (rule.pattern.test(cleanDetails) && !rule.pattern.test(cleanSummary)) {
      hits.push(rule.label);
      if (hits.length >= MAX_RISK_BADGES) break;
    }
  }
  return hits;
}

function buildCollapsibleResult(
  rawSummary: string,
  rawDetails: string,
  hasMarker: boolean,
  streaming: boolean,
): ParsedMessageDetails {
  const detailChars = countChars(rawDetails);
  return {
    summary: rawSummary,
    details: rawDetails,
    hasMarker,
    collapsible: true,
    isGeneratingDetails: streaming,
    meta: {
      charCount: detailChars,
      hasTable: TABLE_SEP_RE.test(rawDetails),
      hasCode: FENCE_ANY_LINE_RE.test(rawDetails),
      hasFileLink: FILE_LINK_RE.test(rawDetails),
    },
    hiddenRisks: scanHiddenDetailRisks(rawSummary, rawDetails),
  };
}

function findAutoCollapseSplit(lines: string[], normalized: string): { summary: string; details: string } | null {
  const totalChars = countChars(normalized);
  const nonEmptyTotal = lines.filter((l) => l.trim().length > 0).length;
  const hasRichBlock = TABLE_SEP_RE.test(normalized) || FENCE_ANY_LINE_RE.test(normalized);
  const hasSectionBreak = lines.some((l) => HR_LINE_RE.test(l) || HEADING_LINE_RE.test(l));
  const shouldFold =
    totalChars >= AUTO_COLLAPSE_CHAR_THRESHOLD ||
    (nonEmptyTotal >= 6 && totalChars >= 140) ||
    (hasRichBlock && totalChars >= 160) ||
    (hasSectionBreak && totalChars >= 120);
  if (!shouldFold) return null;

  let hrSplit = -1;
  let headingSplit = -1;
  let paraSplit = -1;
  let fallbackLineSplit = -1;
  let nonEmptySeen = 0;
  let summaryCharsSeen = 0;

  let fenceChar = '';
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (fenceChar) {
      if (trimmed.length >= fenceLen && trimmed === fenceChar.repeat(trimmed.length)) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }
    const fenceMatch = line.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      if (nonEmptySeen >= 1 && fallbackLineSplit === -1) {
        fallbackLineSplit = i;
      }
      fenceChar = fenceMatch[1][0];
      fenceLen = fenceMatch[1].length;
      continue;
    }

    if (nonEmptySeen >= 1 && summaryCharsSeen <= AUTO_COLLAPSE_MAX_SUMMARY_CHARS) {
      if (hrSplit === -1 && nonEmptySeen <= 6 && HR_LINE_RE.test(line)) {
        hrSplit = i;
      } else if (headingSplit === -1 && nonEmptySeen <= 6 && HEADING_LINE_RE.test(line)) {
        headingSplit = i;
      } else if (paraSplit === -1 && nonEmptySeen <= 5 && trimmed === '') {
        paraSplit = i;
      }
    }

    if (trimmed.length > 0) {
      // Stop fallback summary before a Markdown table starts.
      if (nonEmptySeen >= 1 && fallbackLineSplit === -1 && TABLE_ROW_RE.test(line)) {
        fallbackLineSplit = i;
      }
      nonEmptySeen += 1;
      summaryCharsSeen += Array.from(trimmed).length;
      if (fallbackLineSplit === -1 && (nonEmptySeen >= 3 || summaryCharsSeen >= 140)) {
        fallbackLineSplit = i + 1;
      }
    }
  }

  const candidates = [
    hrSplit > 0 ? { sumEnd: hrSplit, detStart: hrSplit + 1 } : null,
    headingSplit > 0 ? { sumEnd: headingSplit, detStart: headingSplit } : null,
    paraSplit > 0 ? { sumEnd: paraSplit, detStart: paraSplit + 1 } : null,
    fallbackLineSplit > 0 && fallbackLineSplit < lines.length
      ? { sumEnd: fallbackLineSplit, detStart: fallbackLineSplit }
      : null,
  ];

  for (const cand of candidates) {
    if (!cand) continue;
    const sumLines = lines.slice(0, cand.sumEnd);
    if (walkLinesWithFenceState(sumLines).endsInFence) continue;
    const rawSummary = sumLines.join('\n').trim();
    const rawDetails = lines.slice(cand.detStart).join('\n').trim();
    if (countChars(rawSummary) >= 8 && countChars(rawDetails) >= AUTO_COLLAPSE_MIN_DETAILS) {
      return { summary: rawSummary, details: rawDetails };
    }
  }
  return null;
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
      if (autoSplit) {
        return buildCollapsibleResult(autoSplit.summary, autoSplit.details, false, false);
      }
    }
    return { summary, details: '', hasMarker: false, collapsible: false, isGeneratingDetails: false, meta: EMPTY_META, hiddenRisks: [] };
  }

  const rawSummary = lines.slice(0, markerIdx).join('\n').trim();
  const rawDetails = lines.slice(markerIdx + 1).join('\n').trim();
  const detailChars = countChars(rawDetails);
  const totalChars = countChars(rawSummary) + detailChars;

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
