import { decodeEmployeeShareCode } from '@musedesk/core';
import {
  buildSanitizedTeamBundle,
  parseAndValidateTeamBundle,
  redactBundleSecrets,
  type SecretFinding,
  scanBundleSecrets,
  TEAM_BUNDLE_KIND,
  TEAM_BUNDLE_SCHEMA_VERSION,
  type TeamBundle,
  VALID_BUNDLE_SKILL_SLUG_RE,
} from '@/features/workspace/teamBundleSchema';
import type { Agent, Thread } from '@/types/musedesk';

export const HUB_SHARE_PREFIX = 'MUSEDESK-HUB-V1:';
export const HUB_SHARE_MAX_BYTES = 32 * 1024;

const EXTRA_SECRET_PATTERNS: Array<{ kind: SecretFinding['kind']; re: RegExp }> = [
  { kind: 'token', re: /\bxox[baprs]-[A-Za-z0-9-]{8,}\b/g },
  { kind: 'api_key', re: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { kind: 'token', re: /\bmdt_[A-Za-z0-9_-]{12,}\b/g },
  { kind: 'token', re: /\bgh[osu]_[A-Za-z0-9]{10,}\b/g },
];

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function fnv1a32Hex(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], has1 = i + 1 < bytes.length, has2 = i + 2 < bytes.length;
    const n = (b0 << 16) | ((has1 ? bytes[i + 1] : 0) << 8) | (has2 ? bytes[i + 2] : 0);
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] + (has1 ? B64_CHARS[(n >> 6) & 63] : '') + (has2 ? B64_CHARS[n & 63] : '');
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(raw: string): Uint8Array | null {
  if (!raw || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const std = raw.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (std.length % 4)) % 4;
  if (pad === 3) return null;
  const padded = std + '='.repeat(pad);
  const out: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = B64_CHARS.indexOf(padded[i]), c1 = B64_CHARS.indexOf(padded[i + 1]);
    const c2 = padded[i + 2] === '=' ? -1 : B64_CHARS.indexOf(padded[i + 2]);
    const c3 = padded[i + 3] === '=' ? -1 : B64_CHARS.indexOf(padded[i + 3]);
    if (c0 < 0 || c1 < 0 || (padded[i + 2] !== '=' && c2 < 0) || (padded[i + 3] !== '=' && c3 < 0)) return null;
    const n = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    out.push((n >> 16) & 0xff);
    if (c2 >= 0) out.push((n >> 8) & 0xff);
    if (c3 >= 0) out.push(n & 0xff);
  }
  return new Uint8Array(out);
}

function mapTextFields(bundle: TeamBundle, fn: (field: string, val: string) => string): TeamBundle {
  return {
    ...bundle,
    bundleName: fn('bundleName', bundle.bundleName),
    ...(bundle.description ? { description: fn('description', bundle.description) } : {}),
    agents: bundle.agents.map((a, i) => ({
      ...a,
      name: fn(`agents[${i}].name`, a.name),
      role: fn(`agents[${i}].role`, a.role),
      ...(a.profile
        ? {
            profile: {
              ...a.profile,
              ...(a.profile.summary ? { summary: fn(`agents[${i}].profile.summary`, a.profile.summary) } : {}),
              ...(a.profile.instructions ? { instructions: fn(`agents[${i}].profile.instructions`, a.profile.instructions) } : {}),
              ...(a.profile.strengths ? { strengths: a.profile.strengths.map((s, si) => fn(`agents[${i}].profile.strengths[${si}]`, s)) } : {}),
              ...(a.profile.examplePrompts ? { examplePrompts: a.profile.examplePrompts.map((s, si) => fn(`agents[${i}].profile.examplePrompts[${si}]`, s)) } : {}),
            },
          }
        : {}),
    })),
    groups: bundle.groups.map((g, gi) => ({
      ...g,
      name: fn(`groups[${gi}].name`, g.name),
      ...(g.workflow ? { workflow: { ...g.workflow, steps: g.workflow.steps.map((s, si) => ({ ...s, title: fn(`groups[${gi}].workflow.steps[${si}].title`, s.title) })) } } : {}),
    })),
    ...(bundle.workspaceRules ? { workspaceRules: bundle.workspaceRules.map((r, ri) => ({ ...r, content: fn(`workspaceRules[${ri}].content`, r.content) })) } : {}),
  };
}

export function scanHubBundleSecrets(bundle: TeamBundle): SecretFinding[] {
  const base = scanBundleSecrets(bundle);
  const seen = new Set(base.map((f) => `${f.field}:${f.kind}:${f.sample}`));
  mapTextFields(bundle, (field, val) => {
    for (const pat of EXTRA_SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      for (const m of val.match(pat.re) ?? []) {
        const sample = m.length > 24 ? `${m.slice(0, 12)}…${m.slice(-6)}` : m;
        const key = `${field}:${pat.kind}:${sample}`;
        if (!seen.has(key)) {
          seen.add(key);
          base.push({ field, kind: pat.kind, sample });
        }
      }
    }
    return val;
  });
  return base;
}

export function redactHubBundleSecrets(bundle: TeamBundle): TeamBundle {
  return mapTextFields(redactBundleSecrets(bundle), (_field, val) => {
    let clean = val;
    for (const pat of EXTRA_SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      clean = clean.replace(pat.re, '[REDACTED]');
    }
    return clean;
  });
}

export function buildHubShareBundle(input: { bundleName: string; description?: string; agents: Agent[]; groups: Thread[] }): TeamBundle {
  const sanitized = buildSanitizedTeamBundle({ ...input, includeRules: false });
  return {
    ...sanitized,
    agents: sanitized.agents.map((a) => ({ ...a, permissionMode: a.permissionMode === 'readonly' ? 'readonly' : 'ask' })),
  };
}

export type EncodeHubShareCodeResult = { ok: true; code: string; byteLength: number } | { ok: false; error: string };

export function encodeHubShareCode(bundle: TeamBundle): EncodeHubShareCodeResult {
  const findings = scanHubBundleSecrets(bundle);
  if (findings.length > 0) return { ok: false, error: `检测到 ${findings.length} 处未脱敏敏感信息，请先点击「一键打码」` };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(bundle));
  const code = `${HUB_SHARE_PREFIX}${fnv1a32Hex(jsonBytes)}.${base64UrlEncode(jsonBytes)}`;
  const byteLength = new TextEncoder().encode(code).length;
  if (byteLength > HUB_SHARE_MAX_BYTES) return { ok: false, error: '分享码超过 32 KB 上限，请减少成员或精简指令后重试' };
  return { ok: true, code, byteLength };
}

export type HubImportFormat = 'hub_code' | 'emp_code' | 'json';
export type ParseHubImportResult =
  | { ok: true; format: HubImportFormat; bundle: TeamBundle; warnings: string[]; downgradedCount: number }
  | { ok: false; error: string };

function enforceSafeImportPermissions(bundle: TeamBundle, baseWarnings: string[]) {
  const warnings = [...baseWarnings];
  let downgradedCount = 0;
  const agents = bundle.agents.map((a) => {
    if (a.permissionMode !== 'ask' && a.permissionMode !== 'readonly') {
      downgradedCount += 1;
      warnings.push(`成员「${a.name}」已按安全策略降级为手动审批`);
      return { ...a, permissionMode: 'ask' as const };
    }
    return a;
  });
  return { bundle: { ...bundle, agents }, warnings, downgradedCount };
}

export function parseHubImportInput(raw: string): ParseHubImportResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: false, error: '请粘贴 MUSEDESK-HUB-V1 / MUSEDESK-EMP-V1 分享码或班底 JSON' };
  if (trimmed.startsWith(HUB_SHARE_PREFIX)) {
    if (new TextEncoder().encode(trimmed).length > HUB_SHARE_MAX_BYTES) return { ok: false, error: '分享码超过 32 KB 上限，已拒绝解析' };
    const body = trimmed.slice(HUB_SHARE_PREFIX.length).replace(/\s+/g, '');
    const dotIdx = body.indexOf('.');
    if (dotIdx !== 8 || dotIdx >= body.length - 1) return { ok: false, error: '分享码格式损坏或被截断，请检查是否完整复制' };
    const givenSum = body.slice(0, 8).toLowerCase();
    const bytes = base64UrlDecode(body.slice(9));
    if (!/^[0-9a-f]{8}$/.test(givenSum) || !bytes) return { ok: false, error: '分享码编码损坏，请重新复制' };
    if (fnv1a32Hex(bytes) !== givenSum) return { ok: false, error: '分享码校验和不匹配（可能被篡改或换行截断）' };
    let jsonText = '';
    try {
      jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return { ok: false, error: '分享码 UTF-8 内容损坏' };
    }
    const res = parseAndValidateTeamBundle(jsonText);
    if (!res.ok) return res;
    return { ok: true, format: 'hub_code', ...enforceSafeImportPermissions(res.bundle, res.warnings) };
  }
  if (trimmed.startsWith('MUSEDESK-EMP-V1:')) {
    const decoded = decodeEmployeeShareCode(trimmed);
    if (!decoded.ok || !decoded.payload) return { ok: false, error: `单员工分享码无效（${decoded.errorCode || 'corrupted_payload'}）` };
    const p = decoded.payload;
    const safeSkills = p.officialSkills.map((s) => s.trim().toLowerCase()).filter((s) => VALID_BUNDLE_SKILL_SLUG_RE.test(s));
    const bundle: TeamBundle = {
      schemaVersion: TEAM_BUNDLE_SCHEMA_VERSION,
      kind: TEAM_BUNDLE_KIND,
      bundleName: p.name.slice(0, 48),
      ...(p.summary ? { description: p.summary.slice(0, 240) } : {}),
      exportedAt: new Date().toISOString(),
      agents: [{
        localRef: 'member_1', name: p.name, role: p.role, grad: p.grad, permissionMode: 'ask',
        profile: {
          ...(p.summary ? { summary: p.summary } : {}),
          ...(p.instructions ? { instructions: p.instructions } : {}),
          ...(p.strengths.length ? { strengths: p.strengths } : {}),
          ...(p.examplePrompts.length ? { examplePrompts: p.examplePrompts } : {}),
          ...(safeSkills.length ? { boundSkills: safeSkills } : {}),
        },
      }],
      groups: [],
    };
    const warnings = decoded.skippedSkillCount ? [`已过滤 ${decoded.skippedSkillCount} 个非官方或无效技能引用`] : [];
    return { ok: true, format: 'emp_code', bundle, warnings, downgradedCount: 0 };
  }
  const jsonRes = parseAndValidateTeamBundle(trimmed);
  if (!jsonRes.ok) return jsonRes;
  return { ok: true, format: 'json', ...enforceSafeImportPermissions(jsonRes.bundle, jsonRes.warnings) };
}
