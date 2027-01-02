#!/usr/bin/env node
/**
 * Zero-dependency Copy Governance Linter for MuseDesk.
 * Enforces evidence-based copywriting rules and blocks deprecated billing/cloud-proxy copy in CI.
 *
 * Usage:
 *   node scripts/copy-lint.mjs [path1 path2 ...]
 *   node scripts/copy-lint.mjs --warn-only [path1 ...]
 *   node scripts/copy-lint.mjs --json [path1 ...]
 *
 * Default targets (when no positional paths are provided):
 *   web/src README.md README.zh-CN.md
 *
 * Inline escape hatch (must include a non-empty reason):
 *   // copy-lint-allow: <reason>
 *   <!-- copy-lint-allow: <reason> -->
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_TARGETS = ['web/src', 'README.md', 'README.zh-CN.md'];
export const DEFAULT_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.html', '.md', '.mdx', '.json']);
export const DEFAULT_IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-release',
  '.next',
  'build',
  'coverage',
  'target',
  '.venv',
  '__pycache__',
  'vendor',
  'third_party',
  'bleed-core',
]);

export const IGNORE_FILE_PATTERNS = [
  /package-lock\.json$/i,
  /pnpm-lock\.yaml$/i,
  /yarn\.lock$/i,
  /\.test\.[cm]?[jt]sx?$/i,
  /\.spec\.[cm]?[jt]sx?$/i,
  /copy[-_]?lint\./i,
  /copyGuard/i,
  /zh-anti-slop\.json$/i,
  /product-marketing(\.template)?\.md$/i,
  /COPY_RULES\.md$/i,
  /BannedJargon\.yml$/i,
  /fonts-catalog\.json$/i,
  /openapi\.json$/i,
];

const ALLOW_DIRECTIVE_RE = /copy-lint-allow:\s*\S+/;

export const RULES = [
  {
    id: 'zh-banned-jargon',
    severity: 'error',
    pattern:
      /(?:深度)?赋能|商业闭环|成长闭环|体验闭环|(?<![\u4e00-\u9fa5])闭环(?!测试|验证|单测)|无缝(?:衔接|集成|切换|接入|协作|协同|融合)|极致(?:体验|性能|效率|流畅)|重新定义|释放潜能|一站式(?:解决|赋能|平台|体验)|颠覆性|全链路(?:赋能|闭环|打通)|核心抓手|降本增效|数智化|生态矩阵|降维打击|引领未来|革命性(?:突破|体验)|丝滑体验|智能高效|全自动智能/g,
    message: '命中中文空洞黑话/无证据形容词，请删除形容词，改为具体对象、动作或可核验证据',
  },
  {
    id: 'en-banned-jargon',
    severity: 'error',
    pattern:
      /\b(?:seamlessly|seamless|revolutionize|revolutionizing|redefine|redefining|supercharge|game-changer|unlock the power|harness the power|delve into|next-generation|world-class|cutting-edge|empower(?:s|ing)?\s+(?:your|teams|users)|holistic|synergy|elevate your)\b/gi,
    message: 'Banned marketing/AI-slop buzzword — replace with concrete action, object, or measured evidence',
  },
  {
    id: 'ai-tell-pattern',
    severity: 'error',
    pattern:
      /不只是[^。\n]{1,24}[，,]?\s*更是|不是[^。\n]{1,20}[，,]?\s*而是[^。\n]{1,24}(?:革命|未来|范式|时代)|it'?s not (?:just )?[^.\n]{2,30},\s*it'?s\b/gi,
    message: '命中 AI 反转套路句式（不只是X更是Y / It is not X, it is Y），请直接陈述事实',
  },
  {
    id: 'outdated-billing-copy',
    severity: 'error',
    pattern:
      /云代付|积分充值|套餐升级|购买套餐|升级\s*Pro|开通会员|订阅套餐|按量扣费|充值余额|\b(?:Upgrade to Pro|Buy Credits|Cloud Proxy Billing)\b/gi,
    message: '命中已下线的云代付/付费套餐口径（MuseDesk 为 100% 纯免费 + 100% 纯本地，严禁付费文案回流）',
  },
  {
    id: 'vague-cta-button',
    severity: 'warn',
    pattern: />\s*(?:立即体验|了解更多|马上开始|Learn More|Get Started Now)\s*</g,
    message: '按钮文案偏空泛，建议改为「动词 + 对象」（如「连接本机电脑」「打开画布」「复制命令」）',
  },
];

export function parseArgs(argv) {
  let warnOnly = false;
  let jsonOut = false;
  const targets = [];
  for (const arg of argv) {
    if (arg === '--warn-only') warnOnly = true;
    else if (arg === '--json') jsonOut = true;
    else targets.push(arg);
  }
  return {
    warnOnly,
    jsonOut,
    targets: targets.length > 0 ? targets : [...DEFAULT_TARGETS],
  };
}

export function shouldIgnoreFile(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  return IGNORE_FILE_PATTERNS.some((re) => re.test(norm));
}

export function collectFiles(targetPath, out = [], missing = []) {
  if (!fs.existsSync(targetPath)) {
    missing.push(targetPath);
    return out;
  }
  const stat = fs.lstatSync(targetPath);
  if (stat.isSymbolicLink()) return out;
  if (stat.isFile()) {
    if (DEFAULT_EXTS.has(path.extname(targetPath).toLowerCase()) && !shouldIgnoreFile(targetPath)) {
      out.push(targetPath);
    }
    return out;
  }
  if (!stat.isDirectory()) return out;
  const base = path.basename(targetPath);
  if (DEFAULT_IGNORE_DIRS.has(base)) return out;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      if (!DEFAULT_IGNORE_DIRS.has(entry.name)) collectFiles(full, out, missing);
    } else if (entry.isFile()) {
      if (DEFAULT_EXTS.has(path.extname(entry.name).toLowerCase()) && !shouldIgnoreFile(full)) {
        out.push(full);
      }
    }
  }
  return out;
}

export function scanContent(raw, filePath = '<memory>') {
  const findings = [];
  if (raw.length > 1_500_000) return findings;
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (ALLOW_DIRECTIVE_RE.test(line)) continue;
    for (const rule of RULES) {
      rule.pattern.lastIndex = 0;
      let match;
      while ((match = rule.pattern.exec(line)) !== null) {
        findings.push({
          file: filePath,
          line: i + 1,
          col: match.index + 1,
          ruleId: rule.id,
          severity: rule.severity,
          match: match[0],
          message: rule.message,
        });
        if (match[0].length === 0) break;
      }
    }
  }
  return findings;
}

export function scanFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return scanContent(raw, filePath);
}

export function lintTargets(targets, cwd = process.cwd()) {
  const files = [];
  const missing = [];
  for (const t of targets) {
    collectFiles(path.resolve(cwd, t), files, missing);
  }
  const findings = [];
  for (const f of files) {
    findings.push(...scanFile(f));
  }
  const errors = findings.filter((f) => f.severity === 'error');
  const warnings = findings.filter((f) => f.severity === 'warn');
  return { files, missing, findings, errors, warnings };
}

function runCli(argv) {
  const { warnOnly, jsonOut, targets } = parseArgs(argv);
  const { files, missing, findings, errors, warnings } = lintTargets(targets);

  if (missing.length > 0) {
    const relMissing = missing.map((m) => path.relative(process.cwd(), m) || m);
    console.error(`[copy-lint] Target path not found: ${relMissing.join(', ')}`);
    process.exit(2);
  }

  if (jsonOut) {
    console.log(
      JSON.stringify(
        {
          scannedFiles: files.length,
          errorsCount: errors.length,
          warningsCount: warnings.length,
          findings,
        },
        null,
        2,
      ),
    );
  } else {
    for (const item of findings) {
      const rel = path.relative(process.cwd(), item.file) || item.file;
      const tag = item.severity === 'error' ? 'ERROR' : 'WARN ';
      console.log(`[${tag}] ${rel}:${item.line}:${item.col} (${item.ruleId}) "${item.match}" -> ${item.message}`);
    }
    console.log(
      `\ncopy-lint summary: scanned=${files.length} files, errors=${errors.length}, warnings=${warnings.length}`,
    );
  }

  if (!warnOnly && errors.length > 0) {
    process.exit(1);
  }
}

const isEntryPoint =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  runCli(process.argv.slice(2));
}
