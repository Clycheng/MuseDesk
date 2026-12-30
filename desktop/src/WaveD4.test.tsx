// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DesktopSettings,
  DiagnosticsExportResult,
  DownloadedUpdateResult,
  NodeStatusSnapshot,
  UnbindResult,
  UpdateCheckResult,
  UpdateDownloadProgress,
} from './api';

type EventHandler<T> = (event: { payload: T }) => void;

const invokeMock = vi.fn();
const listeners = new Map<string, EventHandler<unknown>>();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (eventName: string, cb: EventHandler<unknown>) => {
    listeners.set(eventName, cb);
    return () => {
      listeners.delete(eventName);
    };
  }),
}));

import { App } from './App';

function makeStatus(overrides: Partial<NodeStatusSnapshot> = {}): NodeStatusSnapshot {
  return {
    status: 'running',
    paired: true,
    pid: 9200,
    externalPid: null,
    musedeskHome: '/tmp/musedesk-desktop-d4-test',
    serverUrl: 'https://musedesk.cc',
    hostId: 'host-d4',
    hostName: '测试 MacBook',
    retryInSecs: null,
    circuitBroken: false,
    lastError: null,
    uptimeSecs: 60,
    sidecarPath: '/Applications/MuseDesk.app/Contents/MacOS/musedesk-node',
    ...overrides,
  };
}

function makeSettings(overrides: Partial<DesktopSettings> = {}): DesktopSettings {
  return {
    serverUrl: 'https://musedesk.cc',
    musedeskHome: '/tmp/musedesk-desktop-d4-test',
    autostart: false,
    notificationsEnabled: true,
    appVersion: '0.6.52',
    platform: 'macos',
    ...overrides,
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('Wave D4 in-app SHA256 download, graphical unbind, notifications, and diagnostics', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    invokeMock.mockReset();
    listeners.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('streams download progress, verifies SHA256, and opens verified installer or folder', async () => {
    let resolveDownload: ((res: DownloadedUpdateResult) => void) | null = null;
    const updatePayload: UpdateCheckResult = {
      currentVersion: '0.6.52',
      latestVersion: '0.6.53',
      hasUpdate: true,
      signed: false,
      notes: '安全更新',
      pubDate: '2026-12-30T20:00:00Z',
      platform: 'darwin-aarch64',
      downloadUrl:
        'https://github.com/Clycheng/MuseDesk/releases/download/desktop-v0.6.53/MuseDesk-0.6.53-macos-arm64.dmg',
      sha256: '1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
      releaseUrl: 'https://github.com/Clycheng/MuseDesk/releases/tag/desktop-v0.6.53',
      checkedAtMs: 1735560000000,
    };

    invokeMock.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'get_status') return Promise.resolve(makeStatus());
      if (cmd === 'get_settings') return Promise.resolve(makeSettings());
      if (cmd === 'get_logs') return Promise.resolve([]);
      if (cmd === 'check_for_updates') return Promise.resolve(args?.force ? updatePayload : null);
      if (cmd === 'download_update') {
        return new Promise<DownloadedUpdateResult>((resolve) => {
          resolveDownload = resolve;
        });
      }
      if (cmd === 'open_downloaded_file') return Promise.resolve(null);
      return Promise.resolve(null);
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

    const dlBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '下载并校验安装包',
    );
    await act(async () => {
      dlBtn!.click();
    });

    expect(invokeMock).toHaveBeenCalledWith('download_update', {
      url: updatePayload.downloadUrl,
      expectedSha256: updatePayload.sha256,
    });

    // Emit live progress event.
    await act(async () => {
      listeners.get('updater://progress')?.({
        payload: {
          status: 'downloading',
          downloadedBytes: 5 * 1024 * 1024,
          totalBytes: 10 * 1024 * 1024,
          percent: 50,
          fileName: 'MuseDesk-0.6.53-macos-arm64.dmg',
          filePath: null,
          sha256: null,
          error: null,
        } satisfies UpdateDownloadProgress,
      });
    });
    expect(container.textContent).toContain('50%');
    expect(container.textContent).toContain('取消下载');

    // Finish verified download.
    await act(async () => {
      resolveDownload!({
        filePath: '/tmp/musedesk-updates/MuseDesk-0.6.53-macos-arm64.dmg',
        fileName: 'MuseDesk-0.6.53-macos-arm64.dmg',
        sizeBytes: 10 * 1024 * 1024,
        sha256: updatePayload.sha256!,
        verified: true,
      });
    });
    await flush();

    expect(container.textContent).toContain('SHA256 校验通过');
    const installBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '立即打开安装',
    );
    await act(async () => {
      installBtn!.click();
    });
    expect(invokeMock).toHaveBeenCalledWith('open_downloaded_file', {
      path: '/tmp/musedesk-updates/MuseDesk-0.6.53-macos-arm64.dmg',
      revealInFolder: false,
    });
  });

  it('requires explicit confirmation to unbind, passes archiveData/localOnly, and protects externalRunning', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_status') return makeStatus();
      if (cmd === 'get_settings') return makeSettings();
      if (cmd === 'get_logs') return [];
      if (cmd === 'unbind_node') {
        return {
          snapshot: makeStatus({ status: 'notPaired', paired: false, pid: null }),
          archivedPath: '/tmp/musedesk-desktop-d4-test/archive/host_d4',
          localOnly: false,
          message: '本机已解绑',
        } satisfies UnbindResult;
      }
      return null;
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    // Zero CLI unbind instructions remain in UI.
    expect(container.textContent).not.toContain('musedesk-node unbind');

    const expandBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '解绑换号',
    );
    await act(async () => {
      expandBtn!.click();
    });

    const form = container.querySelector<HTMLFormElement>('form.unbind-danger-box')!;
    // Without confirmation checkbox -> blocked client-side.
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('请先勾选确认解绑本机节点');
    expect(invokeMock).not.toHaveBeenCalledWith('unbind_node', expect.anything());

    // Check archive + confirm -> invokes unbind_node and shows archive receipt.
    const archiveBox = form.querySelector<HTMLInputElement>('input[name="unbindArchiveData"]')!;
    const confirmBox = form.querySelector<HTMLInputElement>('input[name="confirmUnbind"]')!;
    await act(async () => {
      archiveBox.click();
      confirmBox.click();
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith('unbind_node', {
      archiveData: true,
      localOnly: false,
    });
    expect(container.textContent).toContain('本机已解绑');
    expect(container.textContent).toContain('/tmp/musedesk-desktop-d4-test/archive/host_d4');
    expect(container.textContent).toContain('未配对');
  });

  it('disables unbind on externalRunning, toggles system notifications, and exports diagnostics', async () => {
    let settingsState = makeSettings({ notificationsEnabled: true });

    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'get_status') {
        return makeStatus({ status: 'externalRunning', pid: null, externalPid: 88594 });
      }
      if (cmd === 'get_settings') return settingsState;
      if (cmd === 'get_logs') return [];
      if (cmd === 'set_notifications_enabled') {
        settingsState = { ...settingsState, notificationsEnabled: Boolean(args?.enabled) };
        return settingsState.notificationsEnabled;
      }
      if (cmd === 'export_diagnostics') {
        return {
          filePath: '/tmp/musedesk-diagnostics/musedesk-diagnostics-20261230.txt',
          fileName: 'musedesk-diagnostics-20261230.txt',
          sizeBytes: 3072,
          logCount: 18,
          generatedAtMs: 1735560000000,
        } satisfies DiagnosticsExportResult;
      }
      if (cmd === 'open_downloaded_file') return null;
      return null;
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    const unbindBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '解绑换号',
    );
    expect(unbindBtn?.disabled).toBe(true);

    // Toggle system notifications switch.
    const notifySwitch = container.querySelector<HTMLButtonElement>(
      'button[role="switch"][aria-label="系统提醒通知"]',
    );
    expect(notifySwitch?.getAttribute('aria-checked')).toBe('true');
    await act(async () => {
      notifySwitch!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('set_notifications_enabled', { enabled: false });
    expect(notifySwitch?.getAttribute('aria-checked')).toBe('false');

    // Export redacted diagnostics report and reveal folder.
    const exportBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '导出诊断报告',
    );
    await act(async () => {
      exportBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('export_diagnostics');
    expect(container.textContent).toContain('musedesk-diagnostics-20261230.txt');
    expect(container.textContent).toContain('3.0 KB');

    const revealBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '打开所在文件夹',
    );
    await act(async () => {
      revealBtn!.click();
    });
    expect(invokeMock).toHaveBeenCalledWith('open_downloaded_file', {
      path: '/tmp/musedesk-diagnostics/musedesk-diagnostics-20261230.txt',
      revealInFolder: true,
    });
  });
});
