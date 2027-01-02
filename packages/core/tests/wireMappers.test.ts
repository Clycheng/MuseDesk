import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLAUDE_COMPAT_PRESETS,
  getClaudeCompatPreset,
  getHostEngineList,
  isClaudeCompatEngine,
  mapEngineList,
  normalizeEngineCatalog,
} from '../src/constants.ts';
import {
  extractRelayMaxTurnsFromWire,
  mapDiagnosticsReportFromWire,
} from '../src/wireMappers.ts';

test('mapDiagnosticsReportFromWire preserves Go DiagnosticsReport schema fields verbatim', () => {
  // 100% isomorphic to Go `node/internal/diagnostics.Report` JSON output.
  const goWirePayload = {
    schemaVersion: 1,
    generatedAt: '2026-12-27T13:30:00Z',
    source: 'node_live',
    nodeVersion: '0.6.6',
    os: 'darwin',
    arch: 'arm64',
    goVersion: 'go1.24.0',
    uptimeSec: 420,
    serverHost: 'musedesk.cc',
    engines: [
      {
        id: 'claude',
        displayName: 'Claude Code',
        kind: 'builtin_cli',
        installed: true,
        ready: true,
        enabled: true,
        version: '1.0.50',
      },
      {
        id: 'volc-custom',
        displayName: 'Volc Ark',
        kind: 'api_openai',
        installed: true,
        ready: true,
        enabled: true,
        model: 'doubao-pro',
        apiKeyStatus: 'configured',
      },
    ],
    runtime: {
      agentCount: 6,
      threadCount: 12,
      activeSessionCount: 3,
      evictedIdleSessions: 5,
      activeWorkflowCount: 1,
      pausedRelayCheckpoints: 2,
      sqliteSizeBytes: 245760,
      sqliteWritable: true,
    },
    recentErrors: [
      {
        ts: 1766842200000,
        component: 'agent.event',
        code: 'provider_err',
        message: 'auth failed [REDACTED] path=~/repo',
      },
    ],
  };

  const mapped = mapDiagnosticsReportFromWire(goWirePayload);
  assert.ok(mapped, 'expected non-null DiagnosticsReport');
  assert.equal(mapped.runtime.agentCount, 6);
  assert.equal(mapped.runtime.threadCount, 12);
  assert.equal(mapped.runtime.activeSessionCount, 3);
  assert.equal(mapped.runtime.evictedIdleSessions, 5);
  assert.equal(mapped.runtime.activeWorkflowCount, 1);
  assert.equal(mapped.runtime.pausedRelayCheckpoints, 2);
  assert.equal(mapped.runtime.sqliteSizeBytes, 245760);
  assert.equal(mapped.runtime.sqliteWritable, true);

  assert.equal(mapped.recentErrors.length, 1);
  assert.equal(mapped.recentErrors[0].ts, 1766842200000);
  assert.equal(mapped.recentErrors[0].component, 'agent.event');
  assert.equal(mapped.recentErrors[0].code, 'provider_err');
  assert.equal(mapped.recentErrors[0].message, 'auth failed [REDACTED] path=~/repo');
});

test('extractRelayMaxTurnsFromWire reads Go relayMaxTurns and supports legacy maxTurns fallback', () => {
  // Primary Go/Schema key: `group.relayLimit.updated` -> { threadId, relayMaxTurns }
  assert.equal(extractRelayMaxTurnsFromWire({ threadId: 'g_1', relayMaxTurns: 15 }), 15);
  assert.equal(extractRelayMaxTurnsFromWire({ threadId: 'g_1', relayMaxTurns: 30 }), 30);
  assert.equal(extractRelayMaxTurnsFromWire({ threadId: 'g_1', relayMaxTurns: -1 }), -1);
  assert.equal(extractRelayMaxTurnsFromWire({ threadId: 'g_1', relayMaxTurns: 8 }), 8);
  // Fallback compatibility
  assert.equal(extractRelayMaxTurnsFromWire({ threadId: 'g_1', maxTurns: 15 }), 15);
  // Invalid values ignored
  assert.equal(extractRelayMaxTurnsFromWire({ threadId: 'g_1', relayMaxTurns: 0 }), undefined);
  assert.equal(extractRelayMaxTurnsFromWire({ threadId: 'g_1', relayMaxTurns: -2 }), undefined);
  assert.equal(extractRelayMaxTurnsFromWire({ threadId: 'g_1' }), undefined);
});

test('normalizeEngineCatalog normalizes claude_compat presets and capabilities', () => {
  assert.equal(CLAUDE_COMPAT_PRESETS.length, 6);
  const deepseek = getClaudeCompatPreset('deepseek_cc');
  assert.ok(deepseek);
  assert.equal(deepseek.defaultBaseUrl, 'https://api.deepseek.com/anthropic');
  assert.equal(deepseek.defaultModel, 'deepseek-chat');

  const catalog = normalizeEngineCatalog([
    {
      engine: 'cc-deepseek',
      installed: true,
      loggedIn: true,
      displayName: 'DeepSeek CC',
      kind: 'claude_compat',
      provider: 'deepseek_cc',
      model: 'deepseek-chat',
    },
  ]);
  const item = catalog.find((e) => e.engine === 'cc-deepseek');
  assert.ok(item, 'expected cc-deepseek in normalized catalog');
  assert.equal(isClaudeCompatEngine(item), true);
  assert.deepEqual(item.capabilities, {
    supportsQuota: false,
    supportsTools: true,
    supportsThinking: true,
    supportsVision: true,
  });
});

test('mapEngineList and getHostEngineList preserve availableModels across builtin and custom engines', () => {
  const mapped = mapEngineList([
    {
      engine: 'antigravity',
      installed: true,
      loggedIn: true,
      model: 'gemini-3-pro',
      availableModels: ['gemini-3-pro', 'gemini-2.5-flash'],
    },
    {
      engine: 'deepseek-api',
      installed: true,
      loggedIn: true,
      kind: 'api_openai',
      provider: 'deepseek',
      model: 'deepseek-chat',
      availableModels: ['deepseek-chat', 'deepseek-reasoner'],
    },
  ]);

  assert.deepEqual(mapped.Antigravity.availableModels, ['gemini-3-pro', 'gemini-2.5-flash']);
  assert.equal(mapped.Antigravity.model, 'gemini-3-pro');
  assert.deepEqual(mapped['deepseek-api'].availableModels, ['deepseek-chat', 'deepseek-reasoner']);

  const hostList = getHostEngineList({
    id: 'h1',
    name: 'Mac',
    kind: 'mac',
    os: 'macOS',
    arch: 'arm64',
    status: 'online',
    engines: mapped,
    usage: {},
  });
  const ag = hostList.find((e) => e.engine === 'antigravity');
  const ds = hostList.find((e) => e.engine === 'deepseek-api');
  assert.deepEqual(ag?.availableModels, ['gemini-3-pro', 'gemini-2.5-flash']);
  assert.equal(ag?.model, 'gemini-3-pro');
  assert.deepEqual(ds?.availableModels, ['deepseek-chat', 'deepseek-reasoner']);
});
