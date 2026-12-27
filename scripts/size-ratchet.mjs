#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const configPath = path.join(__dirname, 'size-ratchet.json');

const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const exemptRegexes = (cfg.exemptPatterns || []).map((p) => new RegExp(p));
const baselines = cfg.baselines || {};
const tsWarn = cfg.limits?.ts?.warn ?? 400;
const tsMax = cfg.limits?.ts?.max ?? 600;
const goWarn = cfg.limits?.go?.warn ?? 500;
const goMax = cfg.limits?.go?.max ?? 700;
const godCeiling = cfg.limits?.godFileCeiling ?? 1500;

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.turbo', 'mobile']);

function countLines(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length === 0) return 0;
  let lines = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0a) lines++;
  }
  if (buf[buf.length - 1] !== 0x0a) lines++;
  return lines;
}

function isExempt(relPath) {
  return exemptRegexes.some((re) => re.test(relPath));
}

function walkSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!/\.(ts|tsx|go)$/.test(entry.name)) continue;
    const rel = path.relative(repoRoot, full).split(path.sep).join('/');
    if (isExempt(rel)) continue;
    out.push({ rel, full });
  }
  return out;
}

function gitOutput(args) {
  try {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function isValidCommit(rev) {
  return Boolean(rev && gitOutput(['rev-parse', '--verify', `${rev}^{commit}`]));
}

function isWorkingTreeClean() {
  return gitOutput(['status', '--porcelain']) === '';
}

function detectBaseRev() {
  const envBase = process.env.RATCHET_BASE_REV?.trim();
  if (envBase && isValidCommit(envBase)) return envBase;

  if (process.env.GITHUB_BASE_REF) {
    const candidate = `origin/${process.env.GITHUB_BASE_REF}`;
    if (isValidCommit(candidate)) {
      const mb = gitOutput(['merge-base', candidate, 'HEAD']);
      if (mb) return mb;
      return candidate;
    }
  }

  const headSha = gitOutput(['rev-parse', 'HEAD']);
  const originMainSha = gitOutput(['rev-parse', '--verify', 'origin/main^{commit}']);
  if (headSha && originMainSha) {
    if (headSha !== originMainSha) {
      const mb = gitOutput(['merge-base', 'origin/main', 'HEAD']);
      if (mb && mb !== headSha) return mb;
    }
    if (isWorkingTreeClean() && isValidCommit('HEAD~1')) {
      return 'HEAD~1';
    }
    return 'HEAD';
  }

  if (isWorkingTreeClean() && isValidCommit('HEAD~1')) {
    return 'HEAD~1';
  }
  if (isValidCommit('HEAD')) {
    return 'HEAD';
  }
  return '';
}

function getNewAndUntrackedFiles(baseRev) {
  const added = new Set();
  if (baseRev) {
    const diffOut = gitOutput(['diff', '--name-only', '--diff-filter=A', baseRev]);
    for (const line of diffOut.split('\n')) {
      if (line.trim()) added.add(line.trim());
    }
  }
  const untracked = gitOutput(['ls-files', '--others', '--exclude-standard']);
  for (const line of untracked.split('\n')) {
    if (line.trim()) added.add(line.trim());
  }
  return added;
}

function getBaseLineCount(baseRev, relPath) {
  if (!baseRev) return null;
  try {
    const content = execFileSync('git', ['show', `${baseRev}:${relPath}`], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (content.length === 0) return 0;
    let lines = 0;
    for (let i = 0; i < content.length; i++) {
      if (content[i] === 0x0a) lines++;
    }
    if (content[content.length - 1] !== 0x0a) lines++;
    return lines;
  } catch {
    return null;
  }
}

const baseRev = detectBaseRev();
const newFiles = getNewAndUntrackedFiles(baseRev);
const files = walkSourceFiles(repoRoot);

const failures = [];
const warnings = [];
let checkedBaselines = 0;

// 1. Strict ratchet check on all baselined legacy god-files (actual <= baseline, zero tolerance).
for (const [rel, maxLines] of Object.entries(baselines)) {
  const full = path.join(repoRoot, rel);
  if (!fs.existsSync(full)) {
    continue; // Deleted file is progress!
  }
  checkedBaselines++;
  const actual = countLines(full);
  if (actual > maxLines) {
    failures.push(
      `[RATCHET] ${rel}: ${actual} lines > baseline ${maxLines} (+${actual - maxLines}). Split code out instead of growing legacy god-files.`,
    );
  }
}

// 2. Non-baselined files: enforce hard ceiling + new/crossing file limits.
for (const { rel, full } of files) {
  if (Object.prototype.hasOwnProperty.call(baselines, rel)) continue;
  const actual = countLines(full);
  const isGo = rel.endsWith('.go');
  const warnLimit = isGo ? goWarn : tsWarn;
  const hardLimit = isGo ? goMax : tsMax;

  if (actual > godCeiling) {
    failures.push(
      `[CEILING] ${rel}: ${actual} lines > ${godCeiling}. Non-baselined files may never become god-files.`,
    );
    continue;
  }

  const isNew = newFiles.has(rel);
  let crossedThreshold = false;
  if (!isNew && actual > hardLimit && baseRev) {
    const prev = getBaseLineCount(baseRev, rel);
    if (prev !== null && prev <= hardLimit) {
      crossedThreshold = true;
    }
  }

  if (isNew || crossedThreshold) {
    if (actual > hardLimit) {
      failures.push(
        `[NEW_FILE_LIMIT] ${rel}: ${actual} lines > hard limit ${hardLimit} (${isGo ? 'Go' : 'TS/TSX'}). Split into smaller focused modules.`,
      );
    } else if (actual > warnLimit) {
      warnings.push(
        `[WARN] ${rel}: ${actual} lines > soft warning ${warnLimit} (hard limit ${hardLimit}).`,
      );
    }
  }
}

for (const w of warnings) {
  console.warn(w);
}

if (failures.length > 0) {
  console.error(`\n[size-ratchet] FAILED with ${failures.length} violation(s):`);
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log(
  `[size-ratchet] PASS (${checkedBaselines} baselined files <= baseline, ${files.length} source files scanned, base=${baseRev || 'none'}, warnings=${warnings.length})`,
);
