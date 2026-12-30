// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopSettings, LogEntry, NodeStatusSnapshot } from './api';
import { LogPanel } from './components/LogPanel';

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
    pid: 2026,
    externalPid: null,
    musedeskHome: '/tmp/musedesk-desktop-test',
    serverUrl: 'https://musedesk.cc',
    hostId: 'host-1',
    hostName: '我的 MacBook',
    retryInSecs: null,
    circuitBroken: false,
    lastError: null,
    uptimeSecs: 10,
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

describe('Wave D1 P0-3 and P2 frontend regressions', () => {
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

  it('requires explicit confirmation before force re-pairing and shows multi-line CLI errors', async () => {
    const running = makeStatus();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_status') return running;
      if (cmd === 'get_settings') return makeSettings();
      if (cmd === 'get_logs') return [];
      if (cmd === 'pair_node') {
        throw 'HTTP 409: 设备已绑定其他账号\n请先在桌面端「解绑换号」后再重新绑定';
      }
      return null;
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    expect(container.textContent).toContain('解绑换号');
    expect(container.textContent).not.toContain('musedesk-node unbind');

    const repairBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '重新配对',
    );
    await act(async () => {
      repairBtn!.click();
    });

    const codeInput = container.querySelector<HTMLInputElement>('input[name="pairingCode"]');
    const form = codeInput!.closest('form')!;

    // Submit without confirmation checkbox must fail client-side without invoking pair_node.
    await act(async () => {
      setInputValue(codeInput!, 'ABCD1234');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('请先勾选确认同账号原地重新绑定');
    expect(invokeMock).not.toHaveBeenCalledWith('pair_node', expect.anything());

    // Check confirmation box -> sends force: true and renders multi-line rejection clearly.
    const checkbox = container.querySelector<HTMLInputElement>('input[name="confirmForceRepair"]');
    await act(async () => {
      checkbox!.click();
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith('pair_node', {
      serverUrl: 'https://musedesk.cc',
      code: 'ABCD1234',
      hostName: null,
      force: true,
    });
    expect(container.textContent).toContain('HTTP 409: 设备已绑定其他账号');
    expect(container.textContent).toContain('解绑换号');
  });

  it('auto-scrolls LogPanel when ring buffer is full (length stays 200) and new seq arrives', async () => {
    const mkLogs = (start: number): LogEntry[] =>
      Array.from({ length: 200 }, (_, i) => ({
        seq: start + i,
        tsMs: 1735540000000 + i * 1000,
        stream: 'stdout',
        line: `line-${start + i}`,
      }));

    await act(async () => {
      root.render(
        <LogPanel open logs={mkLogs(1)} onClose={() => {}} onClear={async () => {}} />,
      );
    });

    const terminal = container.querySelector<HTMLDivElement>('[data-testid="log-terminal"]')!;
    Object.defineProperty(terminal, 'scrollHeight', { value: 900, configurable: true });
    terminal.scrollTop = 100;

    // Push shifted 200-entry window (length unchanged at 200, last seq increases 200 -> 201).
    await act(async () => {
      root.render(
        <LogPanel open logs={mkLogs(2)} onClose={() => {}} onClear={async () => {}} />,
      );
    });
    expect(terminal.scrollTop).toBe(900);
  });

  it('discards stale in-flight uptime poll responses after stop_node completes', async () => {
    vi.useFakeTimers();

    let resolveStalePoll: ((snap: NodeStatusSnapshot) => void) | null = null;
    let statusCalls = 0;

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'get_status') {
        statusCalls += 1;
        if (statusCalls === 1) {
          return Promise.resolve(makeStatus({ uptimeSecs: 10 }));
        }
        return new Promise<NodeStatusSnapshot>((resolve) => {
          resolveStalePoll = resolve;
        });
      }
      if (cmd === 'get_settings') return Promise.resolve(makeSettings());
      if (cmd === 'get_logs') return Promise.resolve([]);
      if (cmd === 'stop_node') {
        return Promise.resolve(makeStatus({ status: 'stopped', pid: null, uptimeSecs: 0 }));
      }
      return Promise.resolve(null);
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    // Advance 10s so the background poll fires and stays in-flight.
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(resolveStalePoll).not.toBeNull();

    // User clicks stop_node while poll is in-flight.
    const stopBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '停止',
    );
    await act(async () => {
      stopBtn!.click();
    });
    await flush();
    expect(container.textContent).toContain('已停止');

    // Now the stale poll resolves with old 'running' snapshot — UI must remain '已停止'.
    await act(async () => {
      resolveStalePoll!(makeStatus({ status: 'running', pid: 2026, uptimeSecs: 20 }));
    });
    await flush();
    expect(container.textContent).toContain('已停止');
  });
});
