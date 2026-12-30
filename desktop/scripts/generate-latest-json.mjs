#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_NOTES_CHARS = 500;

export function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith('--') && i + 1 < argv.length) {
      opts[key.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return opts;
}

export function parseSha256Sums(filePath) {
  const map = new Map();
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (match) {
      map.set(path.basename(match[2].trim()), match[1].toLowerCase());
    }
  }
  return map;
}

export function resolveReleaseNotes({ cliNotes, envNotes, version }) {
  const candidate = [cliNotes, envNotes]
    .map((v) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : ''))
    .find((v) => v.length > 0);
  const raw =
    candidate ||
    `MuseDesk Desktop ${version}（含全局快捷呼出、多屏窗口记忆、服务端连通探活与双端安全更新）`;
  const normalized = raw.replace(/\n{3,}/g, '\n\n').trim();
  const chars = Array.from(normalized);
  if (chars.length <= MAX_NOTES_CHARS) {
    return normalized;
  }
  return `${chars.slice(0, MAX_NOTES_CHARS - 1).join('').trimEnd()}…`;
}

export function buildLatestManifest({ distDir, version, tag, repo, notes, pubDate }) {
  if (!version) {
    throw new Error('[generate-latest-json] --version is required');
  }
  const sumsPath = path.join(distDir, 'SHA256SUMS.txt');
  if (!fs.existsSync(sumsPath)) {
    throw new Error(`[generate-latest-json] Missing ${sumsPath}`);
  }

  const sums = parseSha256Sums(sumsPath);
  const baseDownloadUrl = `https://github.com/${repo}/releases/download/${tag}`;
  const platformSpecs = [
    { key: 'darwin-aarch64', file: `MuseDesk-${version}-macos-arm64.dmg` },
    { key: 'darwin-x86_64', file: `MuseDesk-${version}-macos-x64.dmg` },
    { key: 'windows-x86_64', file: `MuseDesk-${version}-windows-x64-setup.exe` },
    { key: 'windows-x86_64-msi', file: `MuseDesk-${version}-windows-x64.msi` },
  ];

  const platforms = {};
  let allSigned = true;
  for (const spec of platformSpecs) {
    const sha256 = sums.get(spec.file);
    if (!sha256) {
      throw new Error(`[generate-latest-json] Missing SHA256 for expected asset: ${spec.file}`);
    }
    const sigPath = path.join(distDir, `${spec.file}.sig`);
    const signature = fs.existsSync(sigPath) ? fs.readFileSync(sigPath, 'utf8').trim() : '';
    if (!signature) {
      allSigned = false;
    }
    platforms[spec.key] = {
      url: `${baseDownloadUrl}/${spec.file}`,
      sha256,
      signature,
    };
  }

  return {
    version,
    channel: 'desktop-channel',
    notes,
    pub_date: pubDate || new Date().toISOString(),
    releaseUrl: `https://github.com/${repo}/releases/tag/${tag}`,
    signed: allSigned,
    platforms,
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
}

if (isMainModule()) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const distDir = path.resolve(args.dir || 'dist-desktop');
    const version = (args.version || '').trim();
    const tag = (args.tag || `desktop-v${version}`).trim();
    const repo = (args.repo || 'Clycheng/MuseDesk').trim();
    const notes = resolveReleaseNotes({
      cliNotes: args.notes,
      envNotes: process.env.RELEASE_NOTES,
      version,
    });
    const manifest = buildLatestManifest({ distDir, version, tag, repo, notes });
    const outPath = path.join(distDir, 'latest.json');
    fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(
      `[generate-latest-json] Wrote ${outPath} (version=${version}, signed=${manifest.signed}, platforms=${Object.keys(manifest.platforms).length}, notesLen=${Array.from(manifest.notes).length})`,
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
