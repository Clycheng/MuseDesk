#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith('--') && argv[i + 1]) {
      opts[key.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return opts;
}

function parseSha256Sums(filePath) {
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

const args = parseArgs(process.argv.slice(2));
const distDir = path.resolve(args.dir || 'dist-desktop');
const version = (args.version || '').trim();
const tag = (args.tag || `desktop-v${version}`).trim();
const repo = (args.repo || 'Clycheng/MuseDesk').trim();
const notes = (args.notes || `MuseDesk Desktop ${version}（含存储性能管家、双模更新检查与 macOS/Windows 安装包）`).trim();

if (!version) {
  console.error('[generate-latest-json] --version is required');
  process.exit(1);
}

const sumsPath = path.join(distDir, 'SHA256SUMS.txt');
if (!fs.existsSync(sumsPath)) {
  console.error(`[generate-latest-json] Missing ${sumsPath}`);
  process.exit(1);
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
    console.error(`[generate-latest-json] Missing SHA256 for expected asset: ${spec.file}`);
    process.exit(1);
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

const manifest = {
  version,
  channel: 'desktop-channel',
  notes,
  pub_date: new Date().toISOString(),
  releaseUrl: `https://github.com/${repo}/releases/tag/${tag}`,
  signed: allSigned,
  platforms,
};

const outPath = path.join(distDir, 'latest.json');
fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`[generate-latest-json] Wrote ${outPath} (version=${version}, signed=${allSigned}, platforms=${Object.keys(platforms).length})`);
