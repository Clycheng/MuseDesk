import type {
  DiagnosticsEngineItem,
  DiagnosticsRecentError,
  DiagnosticsReport,
} from './types';

/**
 * Maps a raw `host.diagnostics.result` report payload from Go (`node/internal/diagnostics`)
 * to the strongly-typed DiagnosticsReport while preserving all Go/Schema fields verbatim.
 */
export function mapDiagnosticsReportFromWire(raw: unknown): DiagnosticsReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rt = (r.runtime && typeof r.runtime === 'object' ? r.runtime : {}) as Record<string, unknown>;

  const engines: DiagnosticsEngineItem[] = Array.isArray(r.engines)
    ? (r.engines as Array<Record<string, unknown>>).map((e) => ({
        id: String(e.id || ''),
        displayName: String(e.displayName || e.id || ''),
        kind: String(e.kind || ''),
        installed: Boolean(e.installed),
        ready: Boolean(e.ready),
        enabled: e.enabled !== false,
        ...(e.version ? { version: String(e.version) } : {}),
        ...(e.model ? { model: String(e.model) } : {}),
        ...(e.apiKeyStatus === 'configured' || e.apiKeyStatus === 'none'
          ? { apiKeyStatus: e.apiKeyStatus as 'configured' | 'none' }
          : {}),
        ...(typeof e.envKeyCount === 'number' ? { envKeyCount: e.envKeyCount } : {}),
      }))
    : [];

  const recentErrors: DiagnosticsRecentError[] = Array.isArray(r.recentErrors)
    ? (r.recentErrors as Array<Record<string, unknown>>).map((e) => ({
        ts: Number(e.ts || 0),
        component: String(e.component || 'node'),
        ...(e.code ? { code: String(e.code) } : {}),
        message: String(e.message ?? ''),
      }))
    : [];

  return {
    schemaVersion: 1,
    generatedAt: String(r.generatedAt || new Date().toISOString()),
    source: r.source === 'cli_doctor' ? 'cli_doctor' : 'node_live',
    nodeVersion: String(r.nodeVersion || ''),
    os: String(r.os || ''),
    arch: String(r.arch || ''),
    goVersion: String(r.goVersion || ''),
    uptimeSec: Number(r.uptimeSec || 0),
    ...(r.serverHost ? { serverHost: String(r.serverHost) } : {}),
    engines,
    runtime: {
      agentCount: Number(rt.agentCount || 0),
      threadCount: Number(rt.threadCount || 0),
      activeSessionCount: Number(rt.activeSessionCount || 0),
      evictedIdleSessions: Number(rt.evictedIdleSessions || 0),
      activeWorkflowCount: Number(rt.activeWorkflowCount || 0),
      pausedRelayCheckpoints: Number(rt.pausedRelayCheckpoints || 0),
      sqliteSizeBytes: Number(rt.sqliteSizeBytes || 0),
      sqliteWritable: Boolean(rt.sqliteWritable),
    },
    recentErrors,
  };
}

/**
 * Extracts `relayMaxTurns` from a `group.relayLimit.updated` WS body
 * (primary key per Go/Schema: `relayMaxTurns`; fallback: legacy `maxTurns`).
 */
export function extractRelayMaxTurnsFromWire(body: Record<string, unknown> | undefined | null): number | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const raw = typeof body.relayMaxTurns === 'number' ? body.relayMaxTurns : body.maxTurns;
  return typeof raw === 'number' && (raw > 0 || raw === -1) ? raw : undefined;
}
