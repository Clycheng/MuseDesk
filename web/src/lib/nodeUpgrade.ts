import type { DownloadsManifest, Host } from '@/types/musedesk';

export type NodeUpgradePhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'verifying'
  | 'restarting'
  | 'completed'
  | 'busy'
  | 'error';

export interface NodeUpgradeState {
  phase: NodeUpgradePhase;
  targetVersion?: string;
  currentVersion?: string;
  percent?: number;
  activeTurns?: number;
  code?: string;
  message?: string;
  updatedAt: number;
}

export interface UpgradeTarget {
  targetVersion: string;
  currentVersion?: string;
  isLegacyUnknown: boolean;
}

export function normalizeSemver(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/^[vV]+/, '').trim();
}

export function formatVersionBadge(raw?: string): string {
  const clean = normalizeSemver(raw);
  return clean ? `v${clean}` : '';
}

function parseSemverParts(raw?: string): [number, number, number] | null {
  const clean = normalizeSemver(raw);
  if (!clean) return null;
  const core = clean.split(/[-+]/)[0] || '';
  const segs = core.split('.');
  if (segs.length === 0 || segs.length > 3) return null;
  const nums: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < segs.length; i++) {
    if (!/^\d+$/.test(segs[i])) return null;
    nums[i] = Number.parseInt(segs[i], 10);
  }
  return nums;
}

/**
 * Numeric 3-part SemVer comparison (e.g. 0.5.9 < 0.5.10 < 0.6.0).
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareSemver(a?: string, b?: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  for (let i = 0; i < 3; i++) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

/**
 * Determines whether an online host has a downloadable newer musedesk-node package
 * in GET /downloads/manifest.json.
 */
export function findUpgradeTarget(
  host: Pick<Host, 'status' | 'os' | 'arch' | 'nodeVersion'> | null | undefined,
  manifest: DownloadsManifest | null | undefined,
): UpgradeTarget | null {
  if (!host || host.status !== 'online' || !manifest) return null;
  const targetVersion = normalizeSemver(manifest.version);
  if (!targetVersion || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    return null;
  }
  const hostOs = String(host.os || '').trim().toLowerCase();
  const hostArch = String(host.arch || '').trim().toLowerCase();
  if (!hostOs || !hostArch) return null;

  const hasPlatformPkg = manifest.files.some(
    (f) =>
      String(f.os || '').trim().toLowerCase() === hostOs &&
      String(f.arch || '').trim().toLowerCase() === hostArch &&
      Boolean(f.filename) &&
      Boolean(f.url),
  );
  if (!hasPlatformPkg) return null;

  const currentVersion = normalizeSemver(host.nodeVersion);
  if (!currentVersion) {
    return { targetVersion, isLegacyUnknown: true };
  }
  if (compareSemver(currentVersion, targetVersion) < 0) {
    return { targetVersion, currentVersion, isLegacyUnknown: false };
  }
  return null;
}

export function isUpgradeBusyPhase(phase?: NodeUpgradePhase): boolean {
  return phase === 'checking' || phase === 'downloading' || phase === 'verifying' || phase === 'restarting';
}
