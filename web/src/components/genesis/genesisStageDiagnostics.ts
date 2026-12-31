export type GenesisErrorCategory =
  | 'upgrade_required'
  | 'start_timeout'
  | 'stalled'
  | 'no_ready_engine'
  | 'in_progress'
  | 'generic';

export function truncateGenesisChars(raw: string, maxChars: number): string {
  const chars = Array.from(raw);
  if (chars.length <= maxChars) return raw;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…`;
}

/**
 * Returns true if the given semver string is strictly lower than minMajor.minMinor.minPatch.
 * Empty or unparseable versions return false to avoid false-blocking local dev nodes.
 */
export function isNodeVersionBelowMin(
  version: string | undefined,
  minMajor = 0,
  minMinor = 6,
  minPatch = 0,
): boolean {
  const cleaned = String(version || '')
    .trim()
    .replace(/^[vV]+/, '')
    .split(/[-+]/)[0];
  if (!cleaned) return false;
  const parts = cleaned.split('.');
  if (parts.length === 0 || parts.length > 3) return false;
  const nums: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < parts.length; i += 1) {
    if (!/^\d+$/.test(parts[i])) return false;
    nums[i] = Number.parseInt(parts[i], 10);
  }
  const [maj, min, pat] = nums;
  if (maj !== minMajor) return maj < minMajor;
  if (min !== minMinor) return min < minMinor;
  return pat < minPatch;
}

/**
 * Maps all v0.6.2+ genesis error codes (and legacy aliases) to a deterministic diagnostic state.
 */
export function classifyGenesisError(errorCode: string | undefined): GenesisErrorCategory {
  switch (errorCode) {
    case 'node_upgrade_required':
    case 'node_version_too_old':
      return 'upgrade_required';
    case 'genesis_start_timeout':
      return 'start_timeout';
    case 'genesis_stalled':
    case 'act1_timeout':
    case 'timeout':
      return 'stalled';
    case 'no_ready_engine':
      return 'no_ready_engine';
    case 'genesis_in_progress':
      return 'in_progress';
    default:
      return 'generic';
  }
}

/**
 * Desensitizes raw error messages before rendering inside the theater error card:
 * strips stack frames, bearer tokens, API keys, and local absolute paths, and caps length at 160 chars.
 */
export function sanitizeGenesisErrorMessage(
  raw: string | undefined,
  fallback: string,
): string {
  const text = String(raw || '').trim();
  if (!text) return fallback;

  const firstMeaningfulLine =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !/^at\s+/.test(l) && !/^goroutine\s+\d+/.test(l)) || '';

  if (!firstMeaningfulLine) return fallback;

  const redacted = firstMeaningfulLine
    .replace(/\bBearer\s+[A-Za-z0-9._\-+/=]{6,}/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_\-]{8,}/g, '[redacted-key]')
    .replace(/\bAIza[0-9A-Za-z_\-]{12,}/g, '[redacted-key]')
    .replace(/(?:\/Users\/|\/home\/|\/var\/|\/tmp\/|\/etc\/)[^\s"'`)]+/g, '[local-path]')
    .replace(/[A-Za-z]:\\[^\s"'`)]+/g, '[local-path]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!redacted) return fallback;
  return truncateGenesisChars(redacted, 160);
}
