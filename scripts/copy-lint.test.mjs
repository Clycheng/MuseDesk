import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_TARGETS, parseArgs, scanContent, shouldIgnoreFile } from './copy-lint.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LINT_BIN = path.join(__dirname, 'copy-lint.mjs');

test('parseArgs uses MuseDesk default targets and parses flags', () => {
  assert.deepEqual(parseArgs([]), {
    warnOnly: false,
    jsonOut: false,
    targets: DEFAULT_TARGETS,
  });
  assert.deepEqual(parseArgs(['--warn-only', '--json', 'README.md']), {
    warnOnly: true,
    jsonOut: true,
    targets: ['README.md'],
  });
});

test('zh-banned-jargon blocks banned buzzwords and allows technical terms', () => {
  const bad = scanContent('深度赋能团队，实现无缝切换与极致体验，打造一站式平台。');
  const ruleIds = bad.map((f) => f.ruleId);
  assert.equal(bad.length, 4);
  assert.ok(ruleIds.every((id) => id === 'zh-banned-jargon'));
  assert.ok(bad.every((f) => f.severity === 'error'));

  const allowed = scanContent('通过端到端闭环测试与闭环验证，确认所有单测全绿。');
  assert.equal(allowed.length, 0);
});

test('en-banned-jargon blocks marketing buzzwords case-insensitively', () => {
  const bad = scanContent('Seamlessly supercharge your workflow and revolutionize coding with world-class AI.');
  assert.equal(bad.length, 4);
  assert.ok(bad.every((f) => f.ruleId === 'en-banned-jargon' && f.severity === 'error'));
});

test('outdated-billing-copy blocks deprecated cloud-proxy and subscription phrasing', () => {
  const samples = [
    '支持云代付和积分充值',
    '点击套餐升级或购买套餐',
    '立即升级 Pro 或开通会员享受订阅套餐',
    '按量扣费与充值余额实时同步',
    'Upgrade to Pro or Buy Credits with Cloud Proxy Billing',
  ];
  const findings = scanContent(samples.join('\n'));
  const billingHits = findings.filter((f) => f.ruleId === 'outdated-billing-copy');
  assert.equal(billingHits.length, 12);
  assert.ok(billingHits.every((f) => f.severity === 'error'));
});

test('ai-tell-pattern blocks contrast-formula AI slop', () => {
  const bad = scanContent("不只是工具，更是生产力。\nIt's not just an editor, it's a workspace.");
  assert.equal(bad.length, 2);
  assert.ok(bad.every((f) => f.ruleId === 'ai-tell-pattern' && f.severity === 'error'));
});

test('vague-cta-button emits warn severity while concrete button labels pass', () => {
  const warn = scanContent('<button>立即体验</button>\n<a href="/x">Learn More</a>');
  assert.equal(warn.length, 2);
  assert.ok(warn.every((f) => f.ruleId === 'vague-cta-button' && f.severity === 'warn'));

  const concrete = scanContent('<button>连接本机电脑</button>\n<button>Open Workspace</button>');
  assert.equal(concrete.length, 0);
});

test('copy-lint-allow requires a non-empty reason to exempt a line', () => {
  const exempted = scanContent(
    'const sample = "无缝切换"; // copy-lint-allow: anti-slop demo before/after example',
  );
  assert.equal(exempted.length, 0);

  const bareAllow = scanContent('const sample = "无缝切换"; // copy-lint-allow:   ');
  assert.equal(bareAllow.length, 1);
  assert.equal(bareAllow[0].ruleId, 'zh-banned-jargon');
});

test('shouldIgnoreFile skips tests, linter files, and product-marketing archive', () => {
  assert.equal(shouldIgnoreFile('web/src/foo.test.ts'), true);
  assert.equal(shouldIgnoreFile('web/src/bar.spec.tsx'), true);
  assert.equal(shouldIgnoreFile('scripts/copy-lint.mjs'), true);
  assert.equal(shouldIgnoreFile('scripts/copy-lint.test.mjs'), true);
  assert.equal(shouldIgnoreFile('.agents/product-marketing.md'), true);
  assert.equal(shouldIgnoreFile('web/src/components/AccountsModal.tsx'), false);
  assert.equal(shouldIgnoreFile('README.zh-CN.md'), false);
});

test('clean MuseDesk product copy produces zero findings', () => {
  const clean = [
    '装在自己电脑上，Claude 撞限流随时切 Codex 接着写。',
    '100% 纯免费 + 100% 纯本地，使用自带模型账号，代码和聊天记录留在自己电脑上。',
    'Run musedesk-node locally, switch engines in one thread, and keep workspace history isolated.',
  ].join('\n');
  assert.deepEqual(scanContent(clean), []);
});

test('CLI enforces exit codes for errors, warn-only, json output, clean pass, and missing targets', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musedesk-copy-lint-'));
  try {
    const cleanFile = path.join(tmpDir, 'clean.md');
    const badFile = path.join(tmpDir, 'bad.ts');
    const warnFile = path.join(tmpDir, 'warn.tsx');
    fs.writeFileSync(cleanFile, '本地工作区独立保存 SQLite 索引与聊天记录。\n', 'utf8');
    fs.writeFileSync(badFile, 'export const label = "升级 Pro 享无缝切换";\n', 'utf8');
    fs.writeFileSync(warnFile, 'export const btn = <button>立即体验</button>;\n', 'utf8');

    const okRes = spawnSync(process.execPath, [LINT_BIN, cleanFile], { encoding: 'utf8' });
    assert.equal(okRes.status, 0);
    assert.match(okRes.stdout, /errors=0, warnings=0/);

    const failRes = spawnSync(process.execPath, [LINT_BIN, '--json', badFile], { encoding: 'utf8' });
    assert.equal(failRes.status, 1);
    const parsed = JSON.parse(failRes.stdout);
    assert.equal(parsed.scannedFiles, 1);
    assert.equal(parsed.errorsCount, 2);
    assert.deepEqual(
      parsed.findings.map((f) => f.ruleId).sort(),
      ['outdated-billing-copy', 'zh-banned-jargon'],
    );

    const warnOnlyRes = spawnSync(process.execPath, [LINT_BIN, '--warn-only', badFile], { encoding: 'utf8' });
    assert.equal(warnOnlyRes.status, 0);

    const warnRuleRes = spawnSync(process.execPath, [LINT_BIN, warnFile], { encoding: 'utf8' });
    assert.equal(warnRuleRes.status, 0);
    assert.match(warnRuleRes.stdout, /errors=0, warnings=1/);

    const missingRes = spawnSync(process.execPath, [LINT_BIN, path.join(tmpDir, 'nope.md')], {
      encoding: 'utf8',
    });
    assert.equal(missingRes.status, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
