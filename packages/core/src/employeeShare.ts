import { GRADS, PROFILE_LIMITS } from './constants';
import type { Agent, AgentProfile, SkillRef } from './types';

export const EMPLOYEE_SHARE_PREFIX = 'MUSEDESK-EMP-V1:';
export const EMPLOYEE_SHARE_MAX_BYTES = 16 * 1024; // 16 KiB hard ceiling

export interface OfficialSkillMeta {
  id: string;
  displayNameZh: string;
  displayNameEn: string;
  category: string;
}

/**
 * Single-source manifest of the 15 built-in zero-script official skills embedded in musedesk-node.
 * Used as the strict whitelist when exporting and importing shareable employee cards offline.
 */
export const OFFICIAL_SKILL_CATALOG: OfficialSkillMeta[] = [
  { id: 'business-email', displayNameZh: '高情商商务沟通与邮件', displayNameEn: 'Business Email & Outreach', category: 'business' },
  { id: 'code-review-guard', displayNameZh: '代码与改动质量自查', displayNameEn: 'Code Quality Review', category: 'engineering' },
  { id: 'contract-review', displayNameZh: '合同与条款风险清单', displayNameEn: 'Contract Risk Checklist', category: 'office' },
  { id: 'decision-memo', displayNameZh: '一页纸决策备忘录', displayNameEn: 'One-Page Decision Memo', category: 'office' },
  { id: 'doc-structuring', displayNameZh: '长文与零散资料整理', displayNameEn: 'Document Structuring', category: 'efficiency' },
  { id: 'editorial-critique', displayNameZh: '毒舌主编审稿把关', displayNameEn: 'Tough Editorial Review', category: 'writing' },
  { id: 'interview-prep', displayNameZh: '面试与重要谈判预演', displayNameEn: 'Interview & Negotiation Prep', category: 'business' },
  { id: 'market-research', displayNameZh: '竞品与行业结构化调研', displayNameEn: 'Market & Competitor Research', category: 'office' },
  { id: 'meeting-minutes', displayNameZh: '会议纪要与行动项', displayNameEn: 'Meeting Minutes & Actions', category: 'office' },
  { id: 'plain-tone-polish', displayNameZh: '去 AI 味自然润色', displayNameEn: 'Natural Tone Polish', category: 'writing' },
  { id: 'prd-spec-writer', displayNameZh: '产品需求与验收规范', displayNameEn: 'Product Spec & AC Writer', category: 'engineering' },
  { id: 'proposal-audit', displayNameZh: '方案逻辑与漏洞挑刺', displayNameEn: 'Proposal Red-Team Audit', category: 'office' },
  { id: 'social-copywriting', displayNameZh: '多平台传播文案创作', displayNameEn: 'Multi-Channel Copywriting', category: 'writing' },
  { id: 'spreadsheet-insights', displayNameZh: '表格数据解读与摘要', displayNameEn: 'Spreadsheet Insights', category: 'efficiency' },
  { id: 'weekly-report', displayNameZh: '周报与项目进展汇总', displayNameEn: 'Weekly Status Report', category: 'office' },
];

export const BUILTIN_OFFICIAL_SKILL_IDS: string[] = OFFICIAL_SKILL_CATALOG.map((s) => s.id);
export const BUILTIN_OFFICIAL_SKILL_SET = new Set<string>(BUILTIN_OFFICIAL_SKILL_IDS);

export function getOfficialSkillLabel(skillId: string, locale: string): string {
  const item = OFFICIAL_SKILL_CATALOG.find((s) => s.id === skillId);
  if (!item) return skillId;
  return locale === 'zh-CN' ? item.displayNameZh : item.displayNameEn;
}

export interface ShareableEmployeePayload {
  v: 1;
  name: string;
  role: string;
  grad: number;
  summary: string;
  strengths: string[];
  redLines: string[];
  instructions: string;
  examplePrompts: string[];
  greeting: string;
  officialSkills: string[];
}

export interface ShareDraftBuildResult {
  draft: ShareableEmployeePayload;
  skippedPrivateSkillCount: number;
}

export type ShareRiskCategory =
  | 'api_key'
  | 'email'
  | 'phone'
  | 'local_path'
  | 'private_ip'
  | 'secret_kv';

export type ShareDraftField =
  | 'name'
  | 'role'
  | 'summary'
  | 'strengths'
  | 'redLines'
  | 'instructions'
  | 'examplePrompts'
  | 'greeting';

export interface ShareRiskFinding {
  id: string;
  field: ShareDraftField;
  category: ShareRiskCategory;
  match: string;
  snippet: string;
}

export type ShareCodeErrorCode =
  | 'empty'
  | 'too_large'
  | 'invalid_prefix'
  | 'checksum_mismatch'
  | 'corrupted_payload';

export interface DecodeShareCodeResult {
  ok: boolean;
  errorCode?: ShareCodeErrorCode;
  payload?: ShareableEmployeePayload;
  skippedSkillCount?: number;
}

function sliceCodePoints(s: string, maxLen: number): string {
  const trimmed = String(s ?? '').trim();
  if (!trimmed) return '';
  const chars = Array.from(trimmed);
  if (chars.length <= maxLen) return trimmed;
  return chars.slice(0, maxLen).join('').trim();
}

function normalizeMultiline(s: string, maxLen: number): string {
  const unified = String(s ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!unified) return '';
  const chars = Array.from(unified);
  if (chars.length <= maxLen) return unified;
  return chars.slice(0, maxLen).join('').trim();
}

function normalizeStringList(items: unknown, maxItems: number, maxLen: number, dedupeCaseInsensitive = false): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    if (typeof raw !== 'string') continue;
    const clean = sliceCodePoints(raw, maxLen);
    if (!clean) continue;
    const key = dedupeCaseInsensitive ? clean.toLowerCase() : clean;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Extract up to 3 core red-lines from instructions if not explicitly stored separately.
 */
export function extractRedLinesFromInstructions(instructions: string): string[] {
  const text = String(instructions || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return [];
  const lines = text.split('\n').map((l) => l.trim());
  const out: string[] = [];
  let inRedSection = false;
  for (const line of lines) {
    if (/^(核心红线|红线|Core Rules|Red Lines)[:：]?$/i.test(line)) {
      inRedSection = true;
      continue;
    }
    if (inRedSection) {
      if (!line) {
        if (out.length > 0) break;
        continue;
      }
      if (/^(工作流程|Workflow|身份定位|Role)[:：]/i.test(line)) break;
      const cleaned = line.replace(/^(?:\d+[.、)）]|[-*•])\s*/, '').trim();
      if (cleaned) {
        out.push(sliceCodePoints(cleaned, 120));
        if (out.length >= 3) break;
      }
    }
  }
  return out;
}

function resolveOfficialWhitelist(officialSkillIds?: Iterable<string>): Set<string> {
  if (!officialSkillIds) return BUILTIN_OFFICIAL_SKILL_SET;
  const set = new Set<string>();
  for (const id of officialSkillIds) {
    const clean = String(id || '').trim();
    if (clean && BUILTIN_OFFICIAL_SKILL_SET.has(clean)) {
      set.add(clean);
    }
  }
  return set.size > 0 ? set : BUILTIN_OFFICIAL_SKILL_SET;
}

/**
 * Build a strictly whitelisted shareable employee draft from a local Agent.
 * Explicitly drops workspacePath, hostId, engine, trustedRelayTargets, memory, and private/agent skills.
 */
export function buildShareableEmployeeDraft(
  agent: Pick<Agent, 'name' | 'role' | 'grad' | 'profile'> & { greeting?: string },
  officialSkillIds?: Iterable<string>,
): ShareDraftBuildResult {
  const whitelist = resolveOfficialWhitelist(officialSkillIds);
  const profile: AgentProfile = agent.profile ?? {};
  const officialSkills: string[] = [];
  const seenOfficial = new Set<string>();
  let skippedPrivateSkillCount = 0;

  if (Array.isArray(profile.skillRefs) && profile.skillRefs.length > 0) {
    for (const ref of profile.skillRefs) {
      const id = String(ref?.id || '').trim();
      if (!id) continue;
      if (ref.source === 'official' && whitelist.has(id)) {
        if (!seenOfficial.has(id)) {
          seenOfficial.add(id);
          officialSkills.push(id);
        }
      } else {
        skippedPrivateSkillCount++;
      }
    }
  } else if (Array.isArray(profile.boundSkills) && profile.boundSkills.length > 0) {
    for (const rawId of profile.boundSkills) {
      const id = String(rawId || '').trim();
      if (!id) continue;
      if (whitelist.has(id)) {
        if (!seenOfficial.has(id)) {
          seenOfficial.add(id);
          officialSkills.push(id);
        }
      } else {
        skippedPrivateSkillCount++;
      }
    }
  }

  const rawGrad =
    typeof profile.grad === 'number' && Number.isInteger(profile.grad)
      ? profile.grad
      : typeof agent.grad === 'number' && Number.isInteger(agent.grad)
        ? agent.grad
        : 0;
  const grad = ((rawGrad % GRADS.length) + GRADS.length) % GRADS.length;

  const instructions = normalizeMultiline(profile.instructions || '', PROFILE_LIMITS.instructionsMaxChars);
  const redLines = extractRedLinesFromInstructions(instructions);

  const draft: ShareableEmployeePayload = {
    v: 1,
    name: sliceCodePoints(agent.name || 'AI 员工', 48) || 'AI 员工',
    role: sliceCodePoints(agent.role || '', 48),
    grad,
    summary: sliceCodePoints(profile.summary || '', PROFILE_LIMITS.summaryMaxLength),
    strengths: normalizeStringList(profile.strengths, PROFILE_LIMITS.strengthsMaxItems, PROFILE_LIMITS.strengthMaxLength, true),
    redLines,
    instructions,
    examplePrompts: normalizeStringList(
      profile.examplePrompts,
      PROFILE_LIMITS.examplePromptsMaxItems,
      PROFILE_LIMITS.examplePromptMaxLength,
      false,
    ),
    greeting: normalizeMultiline(agent.greeting || '', 600),
    officialSkills: officialSkills.slice(0, PROFILE_LIMITS.skillRefsMaxItems),
  };

  return { draft, skippedPrivateSkillCount };
}

interface RiskRule {
  category: ShareRiskCategory;
  pattern: () => RegExp;
}

const RISK_RULES: RiskRule[] = [
  {
    category: 'api_key',
    pattern: () =>
      /\bsk-[A-Za-z0-9_-]{12,}\b|\bgh[pou]_[A-Za-z0-9]{16,}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b|\bBearer\s+[A-Za-z0-9._-]{12,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    category: 'secret_kv',
    pattern: () =>
      /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|private[_-]?key)\s*[:=]\s*["']?(?!\[(?:已脱敏|REDACTED)\])[^\s"',;]{4,}["']?/gi,
  },
  {
    category: 'email',
    pattern: () => /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    category: 'phone',
    pattern: () =>
      /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)|(?<!\d)\+\d{1,3}[- ]\d{2,4}[- ]\d{3,4}[- ]\d{3,4}(?!\d)/g,
  },
  {
    category: 'local_path',
    pattern: () =>
      /(?<![A-Za-z0-9_.-])\/(?:Users|home|root|etc|var|opt|private)\/[^\s"'<>|)\]]+|(?<![A-Za-z0-9_.-])[A-Za-z]:\\[^\s"'<>|)\]]+/g,
  },
  {
    category: 'private_ip',
    pattern: () =>
      /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|127\.0\.0\.1)\b/g,
  },
];

function makeSnippet(text: string, start: number, len: number): string {
  const from = Math.max(0, start - 16);
  const to = Math.min(text.length, start + len + 16);
  const prefix = from > 0 ? '…' : '';
  const suffix = to < text.length ? '…' : '';
  return (prefix + text.slice(from, to) + suffix).replace(/\s+/g, ' ');
}

function scanFieldText(field: ShareDraftField, text: string, out: ShareRiskFinding[], seenKey: Set<string>): void {
  if (!text) return;
  for (const rule of RISK_RULES) {
    const re = rule.pattern();
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const match = m[0];
      if (!match) break;
      const dedupeKey = `${field}:${rule.category}:${m.index}:${match}`;
      if (!seenKey.has(dedupeKey)) {
        seenKey.add(dedupeKey);
        out.push({
          id: `risk_${out.length + 1}`,
          field,
          category: rule.category,
          match,
          snippet: makeSnippet(text, m.index, match.length),
        });
      }
      if (m.index === re.lastIndex) {
        re.lastIndex++;
      }
    }
  }
}

/**
 * Scan all text fields of a shareable employee draft for the 6 high-risk sensitive categories.
 */
export function scanEmployeeShareRisks(draft: ShareableEmployeePayload): ShareRiskFinding[] {
  const out: ShareRiskFinding[] = [];
  const seen = new Set<string>();
  scanFieldText('name', draft.name, out, seen);
  scanFieldText('role', draft.role, out, seen);
  scanFieldText('summary', draft.summary, out, seen);
  for (const s of draft.strengths) scanFieldText('strengths', s, out, seen);
  for (const r of draft.redLines) scanFieldText('redLines', r, out, seen);
  scanFieldText('instructions', draft.instructions, out, seen);
  for (const p of draft.examplePrompts) scanFieldText('examplePrompts', p, out, seen);
  scanFieldText('greeting', draft.greeting, out, seen);
  return out;
}

function redactString(text: string, token: string): string {
  if (!text) return text;
  let result = text;
  for (const rule of RISK_RULES) {
    result = result.replace(rule.pattern(), token);
  }
  return result;
}

/**
 * Return a deep-cloned draft with all 6 sensitive risk categories replaced by [已脱敏] / [REDACTED].
 * Never mutates the source draft or original employee.
 */
export function redactEmployeeShareDraft(
  draft: ShareableEmployeePayload,
  locale: string = 'zh-CN',
): ShareableEmployeePayload {
  const token = locale === 'zh-CN' ? '[已脱敏]' : '[REDACTED]';
  return {
    v: 1,
    name: redactString(draft.name, token),
    role: redactString(draft.role, token),
    grad: draft.grad,
    summary: redactString(draft.summary, token),
    strengths: draft.strengths.map((s) => redactString(s, token)),
    redLines: draft.redLines.map((r) => redactString(r, token)),
    instructions: redactString(draft.instructions, token),
    examplePrompts: draft.examplePrompts.map((p) => redactString(p, token)),
    greeting: redactString(draft.greeting, token),
    officialSkills: [...draft.officialSkills],
  };
}

// Pure synchronous IEEE 802.3 CRC32 (no WebCrypto / crypto.subtle dependency)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32Hex(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

function utf8Encode(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += String.fromCharCode(bytes[i]);
  }
  return decodeURIComponent(escape(s));
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += B64_ALPHABET[(n >> 18) & 63];
    out += B64_ALPHABET[(n >> 12) & 63];
    if (has1) out += B64_ALPHABET[(n >> 6) & 63];
    if (has2) out += B64_ALPHABET[n & 63];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const std = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (std.length % 4)) % 4;
  if (padLen === 3) return null;
  const padded = std + '='.repeat(padLen);
  const out: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = B64_ALPHABET.indexOf(padded[i]);
    const c1 = B64_ALPHABET.indexOf(padded[i + 1]);
    const c2 = padded[i + 2] === '=' ? -1 : B64_ALPHABET.indexOf(padded[i + 2]);
    const c3 = padded[i + 3] === '=' ? -1 : B64_ALPHABET.indexOf(padded[i + 3]);
    if (c0 < 0 || c1 < 0 || (padded[i + 2] !== '=' && c2 < 0) || (padded[i + 3] !== '=' && c3 < 0)) {
      return null;
    }
    const n = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    out.push((n >> 16) & 0xff);
    if (c2 >= 0) out.push((n >> 8) & 0xff);
    if (c3 >= 0) out.push(n & 0xff);
  }
  return new Uint8Array(out);
}

function sanitizePayload(
  raw: Partial<ShareableEmployeePayload>,
  whitelist: Set<string>,
): { payload: ShareableEmployeePayload; skippedSkillCount: number } {
  const rawGrad = typeof raw.grad === 'number' && Number.isInteger(raw.grad) ? raw.grad : 0;
  const grad = ((rawGrad % GRADS.length) + GRADS.length) % GRADS.length;

  const officialSkills: string[] = [];
  const seenSkills = new Set<string>();
  let skippedSkillCount = 0;
  if (Array.isArray(raw.officialSkills)) {
    for (const item of raw.officialSkills) {
      if (typeof item !== 'string') {
        skippedSkillCount++;
        continue;
      }
      const id = item.trim();
      if (!id) continue;
      if (whitelist.has(id)) {
        if (!seenSkills.has(id)) {
          seenSkills.add(id);
          officialSkills.push(id);
        }
      } else {
        skippedSkillCount++;
      }
    }
  }

  const instructions = normalizeMultiline(raw.instructions || '', PROFILE_LIMITS.instructionsMaxChars);
  const redLines = normalizeStringList(raw.redLines, 3, 120, false);

  const payload: ShareableEmployeePayload = {
    v: 1,
    name: sliceCodePoints(raw.name || '', 48),
    role: sliceCodePoints(raw.role || '', 48),
    grad,
    summary: sliceCodePoints(raw.summary || '', PROFILE_LIMITS.summaryMaxLength),
    strengths: normalizeStringList(raw.strengths, PROFILE_LIMITS.strengthsMaxItems, PROFILE_LIMITS.strengthMaxLength, true),
    redLines: redLines.length > 0 ? redLines : extractRedLinesFromInstructions(instructions),
    instructions,
    examplePrompts: normalizeStringList(
      raw.examplePrompts,
      PROFILE_LIMITS.examplePromptsMaxItems,
      PROFILE_LIMITS.examplePromptMaxLength,
      false,
    ),
    greeting: normalizeMultiline(raw.greeting || '', 600),
    officialSkills: officialSkills.slice(0, PROFILE_LIMITS.skillRefsMaxItems),
  };

  return { payload, skippedSkillCount };
}

/**
 * Encode a strictly whitelisted employee draft into a compact offline share code with IEEE CRC32.
 */
export function encodeEmployeeShareCode(draft: ShareableEmployeePayload): string {
  const { payload } = sanitizePayload(draft, BUILTIN_OFFICIAL_SKILL_SET);
  const jsonBytes = utf8Encode(JSON.stringify(payload));
  const encoded = base64UrlEncode(jsonBytes);
  const checksum = crc32Hex(jsonBytes);
  return `${EMPLOYEE_SHARE_PREFIX}${encoded}.${checksum}`;
}

/**
 * Decode and strictly validate an offline employee share code (zero network, zero script execution).
 */
export function decodeEmployeeShareCode(
  raw: string,
  officialSkillIds?: Iterable<string>,
): DecodeShareCodeResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { ok: false, errorCode: 'empty' };
  }
  const byteLen = utf8Encode(trimmed).length;
  if (byteLen > EMPLOYEE_SHARE_MAX_BYTES) {
    return { ok: false, errorCode: 'too_large' };
  }
  if (!trimmed.startsWith(EMPLOYEE_SHARE_PREFIX)) {
    return { ok: false, errorCode: 'invalid_prefix' };
  }
  const body = trimmed.slice(EMPLOYEE_SHARE_PREFIX.length).replace(/\s+/g, '');
  const dotIdx = body.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === body.length - 1) {
    return { ok: false, errorCode: 'checksum_mismatch' };
  }
  const payloadB64 = body.slice(0, dotIdx);
  const givenCrc = body.slice(dotIdx + 1).toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(givenCrc)) {
    return { ok: false, errorCode: 'checksum_mismatch' };
  }

  const rawBytes = base64UrlDecode(payloadB64);
  if (!rawBytes) {
    return { ok: false, errorCode: 'corrupted_payload' };
  }
  const expectedCrc = crc32Hex(rawBytes);
  if (expectedCrc !== givenCrc) {
    return { ok: false, errorCode: 'checksum_mismatch' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(rawBytes));
  } catch {
    return { ok: false, errorCode: 'corrupted_payload' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errorCode: 'corrupted_payload' };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.v !== 1 || typeof obj.name !== 'string' || !obj.name.trim()) {
    return { ok: false, errorCode: 'corrupted_payload' };
  }

  const whitelist = resolveOfficialWhitelist(officialSkillIds);
  const { payload, skippedSkillCount } = sanitizePayload(obj as Partial<ShareableEmployeePayload>, whitelist);
  if (!payload.name) {
    return { ok: false, errorCode: 'corrupted_payload' };
  }
  return {
    ok: true,
    payload,
    skippedSkillCount,
  };
}

export function buildProfileFromSharePayload(
  payload: ShareableEmployeePayload,
  selectedOfficialSkills: string[],
  grad: number,
): AgentProfile {
  const cleanSkills = selectedOfficialSkills.filter((id) => BUILTIN_OFFICIAL_SKILL_SET.has(id));
  const skillRefs: SkillRef[] = cleanSkills.map((id) => ({
    id,
    source: 'official',
    version: '1.0.0',
  }));
  return {
    grad: ((grad % GRADS.length) + GRADS.length) % GRADS.length,
    summary: sliceCodePoints(payload.summary, PROFILE_LIMITS.summaryMaxLength),
    strengths: payload.strengths.slice(0, PROFILE_LIMITS.strengthsMaxItems),
    instructions: normalizeMultiline(payload.instructions, PROFILE_LIMITS.instructionsMaxChars),
    examplePrompts: payload.examplePrompts.slice(0, PROFILE_LIMITS.examplePromptsMaxItems),
    skillRefs: skillRefs.length > 0 ? skillRefs : undefined,
    boundSkills: cleanSkills.length > 0 ? cleanSkills : undefined,
  };
}
