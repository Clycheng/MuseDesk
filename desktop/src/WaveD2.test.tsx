// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ApiEnginesSummary,
  DesktopSettings,
  EngineMutationResult,
  LocalTenantsSummary,
  NodeStatusSnapshot,
  PublicApiEngine,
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
    pid: 9001,
    externalPid: null,
    musedeskHome: '/tmp/musedesk-desktop-d2-test',
    serverUrl: 'https://musedesk.cc',
    hostId: 'host-d2',
    hostName: '测试 MacBook',
    retryInSecs: null,
    circuitBroken: false,
    lastError: null,
    uptimeSecs: 30,
    sidecarPath: '/Applications/MuseDesk.app/Contents/MacOS/musedesk-node',
    ...overrides,
  };
}

function makeSettings(overrides: Partial<DesktopSettings> = {}): DesktopSettings {
  return {
    serverUrl: 'https://musedesk.cc',
    musedeskHome: '/tmp/musedesk-desktop-d2-test',
    autostart: false,
    appVersion: '0.6.41',
    platform: 'macos',
    ...overrides,
  };
}

function makeEngine(overrides: Partial<PublicApiEngine> = {}): PublicApiEngine {
  return {
    id: 'deepseek',
    displayName: 'DeepSeek',
    kind: 'api_openai',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    contextWindow: 128000,
    accentColor: '#2563eb',
    enabled: true,
    enableTools: true,
    hasApiKey: true,
    apiKeyPreview: 'sk-****5678',
    envVarMissing: false,
    readyForTenants: true,
    createdAt: 1735540000000,
    updatedAt: 1735540000000,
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

describe('Wave D2 onboarding, pure API engines, and zero-knowledge collab UI', () => {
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
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('guides user from empty API key to ready state, masks key, and collapses onboarding bar', async () => {
    let enginesState: ApiEnginesSummary = {
      engines: [],
      readyCount: 0,
      otherEngineCount: 1,
    };
    const tenantsState: LocalTenantsSummary = {
      tenantsDir: '/tmp/musedesk-desktop-d2-test/data/tenants',
      totalCount: 1,
      totalBytes: 4096,
      tenants: [
        {
          tenantId: 'tenant-alice',
          sizeBytes: 4096,
          fileCount: 3,
          lastModifiedMs: 1735540000000,
          hasDatabase: true,
        },
      ],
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
          return enginesState;
        case 'list_local_tenants':
          return tenantsState;
        case 'upsert_api_engine': {
          const input = (args?.input ?? {}) as Record<string, unknown>;
          enginesState = {
            engines: [
              makeEngine({
                id: String(input.id),
                displayName: String(input.displayName),
                model: String(input.model),
              }),
            ],
            readyCount: 1,
            otherEngineCount: 1,
          };
          const res: EngineMutationResult = {
            summary: enginesState,
            reloadAction: 'restarted',
            reloadMessage: '已保存并自动重启本地节点使其生效',
          };
          return res;
        }
        default:
          return null;
      }
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    // Onboarding shows 3-step stepper because readyCount === 0.
    expect(container.textContent).toContain('60 秒上手引导');
    expect(container.textContent).toContain('缺少纯 API 模型');
    expect(container.textContent).toContain('本机另有 1 个非纯 API 引擎配置');
    expect(container.textContent).toContain('tenant-alice');
    expect(container.textContent).toContain('4.0 KB');

    // Click onboarding CTA "配置 API Key" to open engine editor.
    const setupBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '配置 API Key',
    );
    await act(async () => {
      setupBtn!.click();
    });

    const form = container.querySelector<HTMLFormElement>('form.engine-form-box')!;
    const idInput = form.querySelector<HTMLInputElement>('input[name="engineId"]')!;
    const keyInput = form.querySelector<HTMLInputElement>('input[name="engineApiKey"]')!;

    // Reserved built-in ID must be rejected client-side without invoking IPC.
    await act(async () => {
      setInputValue(idInput, 'claude');
      setInputValue(keyInput, 'sk-secret-value-5678');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('内置引擎保留名称');
    expect(invokeMock).not.toHaveBeenCalledWith('upsert_api_engine', expect.anything());

    // Valid DeepSeek slug submits and hides plaintext key, showing masked preview & collapsed ready bar.
    await act(async () => {
      setInputValue(idInput, 'deepseek');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith(
      'upsert_api_engine',
      expect.objectContaining({
        input: expect.objectContaining({
          id: 'deepseek',
          kind: 'api_openai',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          apiKey: 'sk-secret-value-5678',
        }),
      }),
    );
    expect(container.textContent).toContain('sk-****5678');
    expect(container.textContent).not.toContain('sk-secret-value-5678');
    expect(container.textContent).toContain('这台电脑已就绪');
    expect(container.textContent).toContain('可邀请协作');
  });

  it('supports editing without re-entering key, external node notice, two-step delete, and collab shortcuts', async () => {
    let enginesState: ApiEnginesSummary = {
      engines: [makeEngine()],
      readyCount: 1,
      otherEngineCount: 0,
    };

    invokeMock.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case 'get_status':
          return makeStatus({ status: 'externalRunning', pid: null, externalPid: 88594 });
        case 'get_settings':
          return makeSettings();
        case 'get_logs':
          return [];
        case 'list_api_engines':
          return enginesState;
        case 'list_local_tenants':
          return { tenantsDir: '/tmp/t', totalCount: 0, totalBytes: 0, tenants: [] };
        case 'upsert_api_engine': {
          const res: EngineMutationResult = {
            summary: enginesState,
            reloadAction: 'external_restart_required',
            reloadMessage: '配置已保存；检测到外部节点运行中，请手动重启外部节点后生效',
          };
          return res;
        }
        case 'delete_api_engine': {
          enginesState = { engines: [], readyCount: 0, otherEngineCount: 0 };
          return {
            summary: enginesState,
            reloadAction: 'external_restart_required',
            reloadMessage: '已删除模型配置，请重启外部节点',
          } satisfies EngineMutationResult;
        }
        case 'open_workbench':
          return null;
        default:
          return null;
      }
    });

    await act(async () => {
      root.render(<App />);
    });
    await flush();

    // Edit existing engine leaving apiKey empty -> succeeds and shows external node warning (no kill).
    const editBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '编辑',
    );
    await act(async () => {
      editBtn!.click();
    });
    const form = container.querySelector<HTMLFormElement>('form.engine-form-box')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith(
      'upsert_api_engine',
      expect.objectContaining({
        input: expect.objectContaining({ id: 'deepseek', apiKey: '' }),
      }),
    );
    expect(container.textContent).toContain('请手动重启外部节点后生效');

    // Two-step inline delete confirmation.
    const deleteBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '删除',
    );
    await act(async () => {
      deleteBtn!.click();
    });
    expect(invokeMock).not.toHaveBeenCalledWith('delete_api_engine', expect.anything());

    const confirmDeleteBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '确认删除',
    );
    await act(async () => {
      confirmDeleteBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('delete_api_engine', { id: 'deepseek' });

    // Collab shortcuts invoke open_workbench & refresh invokes list_local_tenants.
    const inviteBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '去工作台邀请朋友',
    );
    await act(async () => {
      inviteBtn!.click();
    });
    expect(invokeMock).toHaveBeenCalledWith('open_workbench');

    const refreshBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '刷新',
    );
    await act(async () => {
      refreshBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith('list_local_tenants');
  });
});
