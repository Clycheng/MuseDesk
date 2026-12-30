// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DesktopSettings,
  GlobalShortcutStatus,
  NodeStatusSnapshot,
  ServerHealthProbeResult,
  ThemeMode,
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
    pid: 9300,
    externalPid: null,
    musedeskHome: '/tmp/musedesk-desktop-d5-test',
    serverUrl: 'https://musedesk.cc',
    hostId: 'host-d5',
    hostName: '测试 MacBook',
    retryInSecs: null,
    circuitBroken: false,
    lastError: null,
    uptimeSecs: 90,
    sidecarPath: '/Applications/MuseDesk.app/Contents/MacOS/musedesk-node',
    ...overrides,
  };
}

function makeSettings(overrides: Partial<DesktopSettings> = {}): DesktopSettings {
  return {
    serverUrl: 'https://musedesk.cc',
    musedeskHome: '/tmp/musedesk-desktop-d5-test',
    autostart: false,
    notificationsEnabled: true,
    themeMode: 'system',
    globalShortcutEnabled: true,
    appVersion: '0.6.53',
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

describe('Wave D5 server health probe, global shortcut toggle, and tri-state theme', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    delete document.documentElement.dataset.theme;
    invokeMock.mockReset();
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

  it('probes server connectivity on load and lets user retry after unreachable failure', async () => {
    let probeCount = 0;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_status') return makeStatus();
      if (cmd === 'get_settings') return makeSettings();
      if (cmd === 'get_logs') return [];
      if (cmd === 'get_shortcut_status') {
        return {
          accelerator: 'CmdOrCtrl+Shift+M',
          enabled: true,
          registered: true,
          conflictMessage: null,
        } satisfies GlobalShortcutStatus;
      }
      if (cmd === 'probe_server_health') {
        probeCount += 1;
        if (probeCount === 1) {
          return {
            serverUrl: 'https://musedesk.cc',
            probeUrl: 'https://musedesk.cc/healthz',
            reachable: true,
            statusCode: 200,
            latencyMs: 42,
            checkedAtMs: 1735570000000,
            error: null,
          } satisfies ServerHealthProbeResult;
        }
        return {
          serverUrl: 'https://musedesk.cc',
          probeUrl: 'https://musedesk.cc/healthz',
          reachable: false,
          statusCode: null,
          latencyMs: 5000,
          checkedAtMs: 1735570005000,
          error: '连接超时',
        } satisfies ServerHealthProbeResult;
      }
      return null;
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith('probe_server_health', {
      serverUrl: 'https://musedesk.cc',
    });
    expect(container.textContent).toContain('服务器可达 · 延迟 42 ms');

    const retryBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '测试连接',
    );
    await act(async () => {
      retryBtn!.click();
    });
    await flush();

    expect(container.textContent).toContain('服务器暂不可达');
    expect(container.textContent).toContain('连接超时');
  });

  it('displays global shortcut conflict gracefully and persists toggle & tri-state theme mode', async () => {
    let shortcut: GlobalShortcutStatus = {
      accelerator: 'CmdOrCtrl+Shift+M',
      enabled: true,
      registered: false,
      conflictMessage: '快捷键 CmdOrCtrl+Shift+M 已被其他应用占用',
    };

    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'get_status') return makeStatus();
      if (cmd === 'get_settings') return makeSettings({ themeMode: 'light' });
      if (cmd === 'get_logs') return [];
      if (cmd === 'get_shortcut_status') return shortcut;
      if (cmd === 'set_global_shortcut') {
        shortcut = {
          accelerator: 'CmdOrCtrl+Shift+M',
          enabled: Boolean(args?.enabled),
          registered: false,
          conflictMessage: null,
        };
        return shortcut;
      }
      if (cmd === 'set_theme_mode') {
        return String(args?.themeMode) as ThemeMode;
      }
      return null;
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    expect(document.documentElement.dataset.theme).toBe('light');
    expect(container.textContent).toContain('快捷键 CmdOrCtrl+Shift+M 已被其他应用占用');

    // Toggle global shortcut off.
    const shortcutSwitch = container.querySelector<HTMLButtonElement>(
      'button[role="switch"][aria-label="全局快捷呼出"]',
    );
    expect(shortcutSwitch?.getAttribute('aria-checked')).toBe('true');
    await act(async () => {
      shortcutSwitch!.click();
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith('set_global_shortcut', { enabled: false });
    expect(shortcutSwitch?.getAttribute('aria-checked')).toBe('false');

    // Switch theme mode from light -> dark.
    const darkTab = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
    ).find((b) => b.textContent?.trim() === '深色');
    await act(async () => {
      darkTab!.click();
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith('set_theme_mode', { themeMode: 'dark' });
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
