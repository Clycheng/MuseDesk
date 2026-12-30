// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopSettings, LogEntry, NodeStatusSnapshot } from './api';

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
    status: 'notPaired',
    paired: false,
    pid: null,
    externalPid: null,
    musedeskHome: '/tmp/musedesk-desktop-test',
    serverUrl: 'https://musedesk.cc',
    hostId: null,
    hostName: null,
    retryInSecs: null,
    circuitBroken: false,
    lastError: null,
    uptimeSecs: 0,
    sidecarPath: '/Applications/MuseDesk.app/Contents/MacOS/musedesk-node',
    ...overrides,
  };
}

function makeSettings(overrides: Partial<DesktopSettings> = {}): DesktopSettings {
  return {
    serverUrl: 'https://musedesk.cc',
    musedeskHome: '/tmp/musedesk-desktop-test',
    autostart: false,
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

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('MuseDesk desktop console App', () => {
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

  it('renders unpaired status, validates pairing code, and completes pairing flow', async () => {
    const unpaired = makeStatus();
    const running = makeStatus({
      status: 'running',
      paired: true,
      pid: 43210,
      hostId: 'host-1',
      hostName: '我的 MacBook',
      uptimeSecs: 5,
    });
    const settings = makeSettings();

    invokeMock.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case 'get_status':
          return unpaired;
        case 'get_settings':
          return settings;
        case 'get_logs':
          return [];
        case 'pair_node':
          return running;
        default:
          return null;
      }
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    expect(container.textContent).toContain('未配对');
    expect(container.textContent).toContain('绑定这台电脑');

    const codeInput = container.querySelector<HTMLInputElement>('input[name="pairingCode"]');
    const hostInput = container.querySelector<HTMLInputElement>('input[name="hostName"]');
    const form = codeInput?.closest('form');
    expect(codeInput).toBeTruthy();
    expect(form).toBeTruthy();

    // Invalid short code should fail client-side without invoking IPC.
    await act(async () => {
      setInputValue(codeInput!, '12');
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('配对码长度应为 4–32 位');
    expect(invokeMock).not.toHaveBeenCalledWith('pair_node', expect.anything());

    // Valid 8-char code triggers pair_node and transitions to running + collapsed pair card.
    await act(async () => {
      setInputValue(codeInput!, 'A1B2C3D4');
      setInputValue(hostInput!, '我的 MacBook');
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith('pair_node', {
      serverUrl: 'https://musedesk.cc',
      code: 'A1B2C3D4',
      hostName: '我的 MacBook',
    });
    expect(container.textContent).toContain('运行中');
    expect(container.textContent).toContain('PID 43210');
    expect(container.textContent).toContain('配对成功，本地节点已自动启动');
  });

  it('protects externalRunning node without stop/restart controls', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_status') {
        return makeStatus({
          status: 'externalRunning',
          paired: true,
          externalPid: 88594,
        });
      }
      if (cmd === 'get_settings') return makeSettings();
      if (cmd === 'get_logs') return [];
      return null;
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    expect(container.textContent).toContain('外部节点运行中');
    expect(container.textContent).toContain('88594');
    const buttonTexts = Array.from(container.querySelectorAll('button')).map((b) =>
      b.textContent?.trim(),
    );
    expect(buttonTexts).not.toContain('停止');
    expect(buttonTexts).not.toContain('重启节点');
    expect(buttonTexts).not.toContain('启动节点');
  });

  it('updates ServerURL, toggles autostart, streams logs, and switches unsigned guide tabs', async () => {
    const initialLogs: LogEntry[] = [
      { seq: 1, tsMs: 1735540000000, stream: 'system', line: 'desktop booted' },
    ];
    let currentSettings = makeSettings();

    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case 'get_status':
          return makeStatus({ status: 'running', paired: true, pid: 1001 });
        case 'get_settings':
          return currentSettings;
        case 'get_logs':
          return initialLogs;
        case 'set_autostart':
          currentSettings = { ...currentSettings, autostart: Boolean(args?.enabled) };
          return currentSettings.autostart;
        case 'update_server_url':
          currentSettings = { ...currentSettings, serverUrl: String(args?.serverUrl) };
          return currentSettings;
        case 'clear_logs':
          return null;
        default:
          return null;
      }
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    // Toggle autostart switch.
    const autostartSwitch = container.querySelector<HTMLButtonElement>('button[role="switch"]');
    expect(autostartSwitch?.getAttribute('aria-checked')).toBe('false');
    await act(async () => {
      autostartSwitch!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('set_autostart', { enabled: true });
    expect(autostartSwitch?.getAttribute('aria-checked')).toBe('true');

    // Update ServerURL with invalid public http blocked first, then valid loopback http saved.
    const urlInput = container.querySelector<HTMLInputElement>('#settings-server-url');
    const urlForm = urlInput?.closest('form');
    await act(async () => {
      setInputValue(urlInput!, 'http://evil.example.com');
      urlForm!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('公网地址必须使用 https://');
    expect(invokeMock).not.toHaveBeenCalledWith('update_server_url', expect.anything());

    await act(async () => {
      setInputValue(urlInput!, 'http://127.0.0.1:8080/app');
      urlForm!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('update_server_url', {
      serverUrl: 'http://127.0.0.1:8080',
    });

    // Expand unsigned 2-step guide and switch from macOS to Windows tab.
    const guideBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('查看 2 步放行'),
    );
    await act(async () => {
      guideBtn!.click();
    });
    expect(container.textContent).toContain('隐私与安全性');

    const winTab = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
    ).find((b) => b.textContent?.includes('Windows 放行'));
    await act(async () => {
      winTab!.click();
    });
    expect(container.textContent).toContain('SmartScreen');

    // Push a live stderr log entry and verify drawer display + clear.
    await act(async () => {
      listeners.get('sidecar://log')?.({
        payload: { seq: 2, tsMs: 1735540001000, stream: 'stderr', line: 'ws reconnect failed' },
      });
    });

    const logBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('日志'),
    );
    await act(async () => {
      logBtn!.click();
    });
    expect(container.querySelector('[data-testid="log-terminal"]')?.textContent).toContain(
      'ws reconnect failed',
    );

    const clearBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '清空',
    );
    await act(async () => {
      clearBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('clear_logs');
    expect(container.textContent).toContain('暂无日志记录');
  });

  it('handles crashed circuit-breaker recovery and running restart/stop actions', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_status') {
        return makeStatus({
          status: 'crashed',
          paired: true,
          circuitBroken: true,
          lastError: 'relay refused connection',
        });
      }
      if (cmd === 'get_settings') return makeSettings();
      if (cmd === 'get_logs') return [];
      if (cmd === 'start_node') return makeStatus({ status: 'running', paired: true, pid: 7777 });
      if (cmd === 'stop_node') return makeStatus({ status: 'stopped', paired: true });
      return null;
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    expect(container.textContent).toContain('已暂停自动重启');
    expect(container.textContent).toContain('relay refused connection');

    const startBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '启动节点',
    );
    await act(async () => {
      startBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('start_node');
    expect(container.textContent).toContain('PID 7777');

    const stopBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '停止',
    );
    await act(async () => {
      stopBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('stop_node');
    expect(container.textContent).toContain('已停止');
  });
});
