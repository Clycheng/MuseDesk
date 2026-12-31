import { truncateGenesisChars } from './genesisStageDiagnostics';

export {
  classifyGenesisError,
  isNodeVersionBelowMin,
  sanitizeGenesisErrorMessage,
  type GenesisErrorCategory,
} from './genesisStageDiagnostics';

export interface StageAuroraPalette {
  blobA: string;
  blobB: string;
  ring: string;
}

/** Matches @musedesk/core GRADS[0..5] without requiring Vite path alias resolution in standalone unit tests. */
export const GENESIS_STAGE_GRADS: ReadonlyArray<readonly [string, string]> = [
  ['#64d2ff', '#0a84ff'],
  ['#63e6be', '#20a4a0'],
  ['#da8fff', '#7d5bf2'],
  ['#ffd60a', '#ff9500'],
  ['#ff8aa8', '#ff375f'],
  ['#a2e36b', '#28a745'],
];

const PROMPT_SPLIT_RE =
  /[\s,，。、；;：:！!？?（）()【】\[\]「」『』《》"'/|·—\-]+|(?:的|和|与|及|把|将|帮我|一个|一位|擅长|专注|负责|能够|可以|需要)/g;

const ASCII_WORD_RE = /^[A-Za-z0-9][A-Za-z0-9._+#\-]*$/;

const EN_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your',
  'who', 'can', 'help', 'our', 'are', 'you', 'one', 'role', 'employee',
]);

function extractFileBasename(rawName: string): string {
  const clean = rawName.trim();
  if (!clean) return '';
  const parts = clean.split(/[\\/]/);
  return (parts[parts.length - 1] || '').trim();
}

/**
 * Extracts up to maxCount concise intent phrases & uploaded filenames locally (0 network latency)
 * to animate into the Obsidian Optical Atelier Astral Core on ignition.
 */
export function extractIntentKeywords(
  prompt: string,
  fileNames: string[] = [],
  maxCount = 5,
): string[] {
  const limit = Math.max(0, Math.floor(maxCount));
  if (limit === 0) return [];

  const result: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(trimmed);
  };

  for (const rawFile of fileNames) {
    if (result.length >= limit) break;
    const base = extractFileBasename(rawFile);
    if (!base) continue;
    pushUnique(truncateGenesisChars(base, 16));
  }

  const cleanPrompt = (prompt || '').trim();
  if (cleanPrompt && result.length < limit) {
    const tokens = cleanPrompt
      .split(PROMPT_SPLIT_RE)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    for (const token of tokens) {
      if (result.length >= limit) break;
      if (ASCII_WORD_RE.test(token)) {
        if (token.length < 3 || token.length > 16) continue;
        if (EN_STOP_WORDS.has(token.toLowerCase())) continue;
        pushUnique(token);
      } else {
        const len = Array.from(token).length;
        if (len < 2 || len > 10) continue;
        pushUnique(token);
      }
    }
  }

  return result.slice(0, limit);
}

/**
 * Computes smooth asymptotic stage progress that breathes gracefully up to (ceiling - 4%)
 * during long waits, never reaches a fake 100% before draft convergence, and snaps to 100%
 * on Convergence Sequence step 4.
 */
export function computeAsymptoticProgress(params: {
  rawProgress: number;
  act: string;
  elapsedMs: number;
  mode: 'create' | 'specialize';
  convergingStep: number;
}): number {
  const { rawProgress, act, elapsedMs, mode, convergingStep } = params;
  if (convergingStep >= 4) return 100;
  if (convergingStep === 3) return 94;
  if (convergingStep === 2) return 82;
  if (convergingStep === 1) return 62;

  const safeRaw = Number.isFinite(rawProgress) ? Math.max(0, Math.min(99, rawProgress)) : 0;
  const safeElapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;

  let ceiling = 34;
  let minFloor = 8;
  if (mode === 'specialize') {
    if (act === 'act4_ready') { ceiling = 99; minFloor = 88; }
    else { ceiling = 86; minFloor = 22; }
  } else if (act === 'act1_identity') {
    ceiling = 34; minFloor = 8;
  } else if (act === 'act2_skills') {
    ceiling = 68; minFloor = 36;
  } else if (act === 'act3_rehearsal') {
    ceiling = 92; minFloor = 68;
  } else {
    ceiling = 99; minFloor = 90;
  }

  const targetCap = Math.min(96, Math.max(minFloor, ceiling - 4));
  const base = Math.min(targetCap, Math.max(safeRaw, minFloor));
  const span = Math.max(0, targetCap - base);
  const eased = base + span * (1 - Math.exp(-safeElapsed / 9000));
  return Math.min(96, Math.max(0, Math.round(eased)));
}

/**
 * Resolves the dual-aurora and ring accent colors for the current act, error state,
 * or locked employee identity gradient (GRADS[grad]).
 */
export function resolveStageAuroraPalette(
  act: string,
  isError: boolean,
  identityGrad?: number,
): StageAuroraPalette {
  if (isError) return { blobA: '#d97706', blobB: '#475569', ring: '#fbbf24' };
  if (typeof identityGrad === 'number' && Number.isFinite(identityGrad) && identityGrad >= 0) {
    const pair = GENESIS_STAGE_GRADS[Math.floor(identityGrad) % GENESIS_STAGE_GRADS.length];
    return { blobA: pair[0], blobB: pair[1], ring: pair[0] };
  }
  if (act === 'act1_identity') return { blobA: '#2563eb', blobB: '#7c3aed', ring: '#818cf8' };
  if (act === 'act2_skills') return { blobA: '#7c3aed', blobB: '#06b6d4', ring: '#22d3ee' };
  if (act === 'act3_rehearsal') return { blobA: '#f59e0b', blobB: '#10b981', ring: '#34d399' };
  return { blobA: '#0a84ff', blobB: '#38bdf8', ring: '#60a5fa' };
}

/**
 * Keeps the employee's first greeting in sync when the user renames the drafted employee
 * before hiring (so renaming "林澄" -> "Code review" does not leave stale "我是林澄" in greeting).
 */
export function syncGreetingWithName(
  greeting: string | undefined,
  originalName: string | undefined,
  currentName: string | undefined,
): string {
  const base = String(greeting || '').trim();
  const orig = String(originalName || '').trim();
  const next = String(currentName || '').trim();
  if (!base || !orig || !next || orig === next) return base;
  return base.split(orig).join(next);
}
