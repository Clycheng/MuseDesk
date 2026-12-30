#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '..');
const nodeDir = path.join(repoRoot, 'node');
const binariesDir = path.join(desktopDir, 'src-tauri', 'binaries');

const TARGET_MAP = {
  'aarch64-apple-darwin': { goos: 'darwin', goarch: 'arm64', ext: '' },
  'x86_64-apple-darwin': { goos: 'darwin', goarch: 'amd64', ext: '' },
  'x86_64-pc-windows-msvc': { goos: 'windows', goarch: 'amd64', ext: '.exe' },
  'aarch64-pc-windows-msvc': { goos: 'windows', goarch: 'arm64', ext: '.exe' },
  'x86_64-unknown-linux-gnu': { goos: 'linux', goarch: 'amd64', ext: '' },
  'aarch64-unknown-linux-gnu': { goos: 'linux', goarch: 'arm64', ext: '' },
};

function detectHostTriple() {
  try {
    const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
    const match = out.match(/^host:\s*(.+)$/m);
    if (match?.[1]) {
      return match[1].trim();
    }
  } catch {
    // Fallback to Node platform/arch detection below.
  }

  const key = `${process.platform}-${process.arch}`;
  const fallback = {
    'darwin-arm64': 'aarch64-apple-darwin',
    'darwin-x64': 'x86_64-apple-darwin',
    'win32-x64': 'x86_64-pc-windows-msvc',
    'win32-arm64': 'aarch64-pc-windows-msvc',
    'linux-x64': 'x86_64-unknown-linux-gnu',
    'linux-arm64': 'aarch64-unknown-linux-gnu',
  };
  const triple = fallback[key];
  if (!triple) {
    throw new Error(`Unsupported host platform/arch: ${key}`);
  }
  return triple;
}

function parseTargetArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) {
      return argv[i + 1].trim();
    }
    if (arg.startsWith('--target=')) {
      return arg.slice('--target='.length).trim();
    }
  }
  const envTarget = process.env.TAURI_ENV_TARGET_TRIPLE || process.env.SIDECAR_TARGET_TRIPLE;
  if (envTarget?.trim()) {
    return envTarget.trim();
  }
  return detectHostTriple();
}

const targetTriple = parseTargetArg(process.argv.slice(2));
const spec = TARGET_MAP[targetTriple];
if (!spec) {
  throw new Error(
    `Unsupported target triple "${targetTriple}". Supported: ${Object.keys(TARGET_MAP).join(', ')}`,
  );
}

fs.mkdirSync(binariesDir, { recursive: true });
const outFile = path.join(binariesDir, `musedesk-node-${targetTriple}${spec.ext}`);

console.log(
  `[build-sidecar] Building musedesk-node for ${targetTriple} (GOOS=${spec.goos} GOARCH=${spec.goarch})`,
);

execFileSync(
  'go',
  ['build', '-trimpath', '-ldflags=-s -w', '-o', outFile, './cmd/musedesk-node'],
  {
    cwd: nodeDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      CGO_ENABLED: '0',
      GOOS: spec.goos,
      GOARCH: spec.goarch,
    },
  },
);

if (spec.ext === '') {
  fs.chmodSync(outFile, 0o755);
}

const stat = fs.statSync(outFile);
console.log(
  `[build-sidecar] Ready: ${path.relative(repoRoot, outFile)} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`,
);
