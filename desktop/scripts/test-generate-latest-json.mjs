import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  MAX_NOTES_CHARS,
  buildLatestManifest,
  resolveReleaseNotes,
} from './generate-latest-json.mjs';

test('resolveReleaseNotes prioritizes cliNotes over envNotes and falls back when empty', () => {
  assert.equal(
    resolveReleaseNotes({
      cliNotes: 'CLI explicit notes',
      envNotes: 'Env notes',
      version: '0.6.53',
    }),
    'CLI explicit notes',
  );
  assert.equal(
    resolveReleaseNotes({
      cliNotes: '   ',
      envNotes: 'Wave D5: 全局快捷键 + 窗口记忆\r\n\r\n\r\n修复若干问题',
      version: '0.6.53',
    }),
    'Wave D5: 全局快捷键 + 窗口记忆\n\n修复若干问题',
  );
  const fallback = resolveReleaseNotes({ cliNotes: '', envNotes: '   ', version: '0.6.53' });
  assert.match(fallback, /MuseDesk Desktop 0\.6\.53/);
});

test('resolveReleaseNotes truncates overlong Unicode notes safely to <= 500 chars', () => {
  const longNotes = '更新日志🚀'.repeat(200);
  const truncated = resolveReleaseNotes({ envNotes: longNotes, version: '0.6.53' });
  assert.ok(Array.from(truncated).length <= MAX_NOTES_CHARS);
  assert.ok(truncated.endsWith('…'));
});

test('CLI generates latest.json using dynamic RELEASE_NOTES env var', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musedesk-latest-json-test-'));
  try {
    const version = '0.6.53';
    const hash = 'a'.repeat(64);
    const sums = [
      `${hash}  MuseDesk-${version}-macos-arm64.dmg`,
      `${hash}  MuseDesk-${version}-macos-x64.dmg`,
      `${hash}  MuseDesk-${version}-windows-x64-setup.exe`,
      `${hash}  MuseDesk-${version}-windows-x64.msi`,
    ].join('\n');
    fs.writeFileSync(path.join(tmpDir, 'SHA256SUMS.txt'), `${sums}\n`, 'utf8');

    const scriptPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      'generate-latest-json.mjs',
    );
    execFileSync(
      process.execPath,
      [
        scriptPath,
        '--dir',
        tmpDir,
        '--version',
        version,
        '--tag',
        `desktop-v${version}`,
        '--repo',
        'Clycheng/MuseDesk',
      ],
      {
        env: {
          ...process.env,
          RELEASE_NOTES: 'Wave D5 正式发布：支持 CmdOrCtrl+Shift+M 呼出与多屏安全记忆',
        },
        stdio: 'pipe',
      },
    );

    const parsed = JSON.parse(fs.readFileSync(path.join(tmpDir, 'latest.json'), 'utf8'));
    assert.equal(parsed.version, version);
    assert.equal(parsed.signed, false);
    assert.equal(
      parsed.notes,
      'Wave D5 正式发布：支持 CmdOrCtrl+Shift+M 呼出与多屏安全记忆',
    );
    assert.equal(Object.keys(parsed.platforms).length, 4);

    // Direct API test confirms missing SHA256 throws clearly.
    fs.writeFileSync(path.join(tmpDir, 'SHA256SUMS.txt'), `${hash}  only-one.dmg\n`, 'utf8');
    assert.throws(
      () =>
        buildLatestManifest({
          distDir: tmpDir,
          version,
          tag: `desktop-v${version}`,
          repo: 'Clycheng/MuseDesk',
          notes: 'test',
        }),
      /Missing SHA256/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
