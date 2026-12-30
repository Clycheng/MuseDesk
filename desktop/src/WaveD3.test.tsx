// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DesktopSettings,
  MaintenanceReport,
  MaintenanceStatusPayload,
  NodeStatusSnapshot,
  UpdateCheckResult,
} from './api';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}));

import { App } from './App';

function makeStatus(overrides: Partial<NodeStatusSnapshot> = {}): NodeStatusSnapshot {
  return {
    status: 'running',
    paired: true,
    pid: 9100,
    externalPid: null,
    musedeskHome: '/tmp/musedesk-desktop-d3-test',
    serverUrl: 'https://musedesk.cc',
    hostId: 'host-d3',
    hostName: '测试 MacBook',
    retryInSecs: null,
    circuitBroken: false,
    lastError: null,
    uptimeSecs: 45,
    sidecarPath: '/Applications/MuseDesk.app/Contents/MacOS/musedesk-node',
    ...overrides,
  };
}

function makeSettings(): DesktopSettings {
  return {
    serverUrl: 'https://musedesk.cc',
    musedeskHome: '/tmp/musedesk-desktop-d3-test',
    autostart: false,
    appVersion: '0.6.52',
    platform: 'macos',
  };
}

function makeReport(overrides: Partial<MaintenanceReport> = {}): MaintenanceReport {
  return {
    mode: 'status',
    generatedAt: 1735560000000,
    managedBytes: 42 * 1024 * 1024,
    totalReclaimableBytes: 12 * 1024 * 1024,
    totalFreedBytes: 0,
    disk: {
      path: '/tmp/musedesk-desktop-d3-test',
      totalBytes: 200 * 1024 * 1024 * 1024,
      freeBytes: 10 * 1024 * 1024 * 1024,
      freePercent: 5.0,
      lowDiskAlert: true,
    },
    config: {
      autoEnabled: true,
      intervalHours: 24,
      idleSessionTTLMinutes: 120,
      worktreeTTLDays: 7,
      artifactTTLDays: 14,
      optInDevCaches: false,
    },
    categories: [
      {
        layer: 'L2',
        id: 'logs',
        label: '过期节点日志',
        safeAuto: true,
        itemCount: 2,
        reclaimableBytes: 12 * 1024 * 1024,
        freedBytes: 0,
        skippedCount: 0,
        items: [
          {
            path: '/tmp/musedesk-desktop-d3-test/logs/old.log',
            sizeBytes: 12 * 1024 * 1024,
            action: 'reclaimable',
          },
        ],
      },
    ],
    lastRunAt: 1735550000000,
    ...overrides,
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('Wave D3 maintenance panel, low-disk notice, and update banner', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    invokeMock.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('handles 24h low-disk notice dismissal, auto-toggle, L4 read-only dry-run, and safe clean', async () => {
    let maintPayload: MaintenanceStatusPayload = {
      report: makeReport(),
      shouldShowLowDiskNotice: true,
      lastLowDiskNoticeAt: 0,
    };

    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case 'get_status':
          return makeStatus();
        case 'get_settings':
          return makeSettings();
        case 'get_logs':
          return [];
        case 'list_api_engines':
          return { engines: [], readyCount: 0, otherEngineCount: 0 };
        case 'list_local_tenants':
          return { tenantsDir: '', totalCount: 0, totalBytes: 0, tenants: [] };
        case 'maintenance_status':
          return maintPayload;
        case 'dismiss_low_disk_notice':
          maintPayload = { ...maintPayload, shouldShowLowDiskNotice: false, lastLowDiskNoticeAt: 1 };
          return 1;
        case 'maintenance_set_auto':
          return { ...maintPayload.report.config, autoEnabled: Boolean(args?.enabled) };
        case 'maintenance_dry_run': {
          const withL4 = Boolean(args?.includeDevCaches);
          const cats = [...makeReport().categories];
          if (withL4) {
            cats.push({
              layer: 'L4',
              id: 'dev_caches',
              label: '个人开发缓存',
              safeAuto: false,
              itemCount: 1,
              reclaimableBytes: 50 * 1024 * 1024,
              freedBytes: 0,
              skippedCount: 0,
              items: [{ path: '/Users/demo/Library/Caches/Homebrew', sizeBytes: 50 * 1024 * 1024, action: 'reclaimable' }],
            });
          }
          return makeReport({ mode: 'dry_run', categories: cats });
        }
        case 'maintenance_clean': {
          const cleaned = makeReport({
            mode: 'clean',
            totalReclaimableBytes: 0,
            totalFreedBytes: 12 * 1024 * 1024,
            lastAuditSummary: 'L2 释放 2 项',
          });
          maintPayload = { ...maintPayload, report: cleaned };
          return cleaned;
        }
        default:
          return null;
      }
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    // Low-disk gentle notice appears and dismisses for 24h.
    expect(container.textContent).toContain('磁盘可用空间偏低');
    const dismissBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('24 小时内不再提醒'),
    );
    await act(async () => {
      dismissBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('dismiss_low_disk_notice');
    expect(container.textContent).not.toContain('24 小时内不再提醒');

    // Toggle auto maintenance switch.
    const autoSwitch = container.querySelector<HTMLButtonElement>(
      'button[role="switch"][aria-label="后台定时自动优化"]',
    );
    expect(autoSwitch?.getAttribute('aria-checked')).toBe('true');
    await act(async () => {
      autoSwitch!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('maintenance_set_auto', { enabled: false });
    expect(autoSwitch?.getAttribute('aria-checked')).toBe('false');

    // Opt-in L4 read-only preview + Dry-Run shows L4 read-only badge and exact path.
    const l4Checkbox = container.querySelector<HTMLInputElement>('input[name="includeDevCaches"]')!;
    await act(async () => {
      l4Checkbox.click();
    });
    const dryRunBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Dry-Run 预览',
    );
    await act(async () => {
      dryRunBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('maintenance_dry_run', { includeDevCaches: true });
    expect(container.textContent).toContain('仅只读预览 · 不自动删');

    // One-click safe clean calls maintenance_clean and shows freed receipt.
    const cleanBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '一键安全释放',
    );
    await act(async () => {
      cleanBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('maintenance_clean');
    expect(container.textContent).toContain('共释放 12.0 MB');
  });

  it('checks for updates manually, shows honest unsigned badge + SHA256, and opens official download', async () => {
    const updatePayload: UpdateCheckResult = {
      currentVersion: '0.6.51',
      latestVersion: '0.6.52',
      hasUpdate: true,
      signed: false,
      notes: '修复托盘图标并优化性能',
      pubDate: '2026-12-30T16:00:00Z',
      platform: 'darwin-aarch64',
      downloadUrl:
        'https://github.com/Clycheng/MuseDesk/releases/download/desktop-v0.6.52/MuseDesk-0.6.52-macos-arm64.dmg',
      sha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
      releaseUrl: 'https://github.com/Clycheng/MuseDesk/releases/tag/desktop-v0.6.52',
      checkedAtMs: 1735560000000,
    };

    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case 'get_status':
          return makeStatus();
        case 'get_settings':
          return makeSettings();
        case 'get_logs':
          return [];
        case 'check_for_updates':
          return args?.force ? updatePayload : null;
        case 'open_external_url':
          return null;
        default:
          return null;
      }
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    const checkBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '检查更新',
    );
    await act(async () => {
      checkBtn!.click();
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith('check_for_updates', { force: true });
    expect(container.textContent).toContain('发现新版本 v0.6.52');
    expect(container.textContent).toContain('测试版未签名');
    expect(container.textContent).toContain('abcdef1234567890');

    const releaseBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '查看发布页',
    );
    await act(async () => {
      releaseBtn!.click();
    });
    expect(invokeMock).toHaveBeenCalledWith('open_external_url', {
      url: updatePayload.releaseUrl,
    });
  });

  it('triggers silent update check after 3s on startup without blocking UI', async () => {
    vi.useFakeTimers();

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'get_status') return Promise.resolve(makeStatus());
      if (cmd === 'get_settings') return Promise.resolve(makeSettings());
      if (cmd === 'get_logs') return Promise.resolve([]);
      if (cmd === 'check_for_updates') {
        return Promise.resolve({
          currentVersion: '0.6.51',
          latestVersion: '0.6.51',
          hasUpdate: false,
          signed: false,
          notes: '',
          pubDate: '',
          platform: 'darwin-aarch64',
          downloadUrl: null,
          sha256: null,
          releaseUrl: 'https://github.com/Clycheng/MuseDesk/releases',
          checkedAtMs: 1735560000000,
        } satisfies UpdateCheckResult);
      }
      return Promise.resolve(null);
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith('check_for_updates', { force: false });
    // Silent check returning hasUpdate=false must not show noisy "already latest" toast.
    expect(container.textContent).not.toContain('当前已是最新版本');
  });
});
