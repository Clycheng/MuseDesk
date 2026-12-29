import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, Loader2, ShieldCheck, Upload } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import type { TeamBundle } from '@/features/workspace/teamBundleSchema';
import type { Agent, Thread } from '@/types/musedesk';
import { getMissingOfficialSkills } from './hubCatalog';
import {
  buildHubShareBundle,
  encodeHubShareCode,
  parseHubImportInput,
  redactHubBundleSecrets,
  scanHubBundleSecrets,
} from './hubShareCode';

export interface HubShareImportPanelProps {
  workspaceName: string;
  hostOnline: boolean;
  agents: Agent[];
  groups: Thread[];
  installedOfficialSkills: ReadonlySet<string> | null;
  importing: boolean;
  selectedAgentIds: string[];
  selectedGroupIds: string[];
  redactedOnce: boolean;
  importText: string;
  onToggleAgent: (agentId: string) => void;
  onToggleGroup: (group: Thread) => void;
  onRedactOnce: () => void;
  onImportTextChange: (val: string) => void;
  onImportBundle: (bundle: TeamBundle, actionKey: string) => void;
}

export function HubShareImportPanel({
  workspaceName, hostOnline, agents, groups, installedOfficialSkills, importing,
  selectedAgentIds, selectedGroupIds, redactedOnce, importText,
  onToggleAgent, onToggleGroup, onRedactOnce, onImportTextChange, onImportBundle,
}: HubShareImportPanelProps) {
  const { pick } = useT();
  const [copiedMode, setCopiedMode] = useState<'code' | 'json' | null>(null);

  const exportBundle = useMemo(() => {
    const raw = buildHubShareBundle({
      bundleName: `${workspaceName} 分享班底`,
      agents: agents.filter((a) => selectedAgentIds.includes(a.id)),
      groups: groups.filter((g) => selectedGroupIds.includes(g.id)),
    });
    return redactedOnce ? redactHubBundleSecrets(raw) : raw;
  }, [workspaceName, agents, selectedAgentIds, groups, selectedGroupIds, redactedOnce]);

  const secretFindings = useMemo(() => scanHubBundleSecrets(exportBundle), [exportBundle]);
  const hasAgents = exportBundle.agents.length > 0;
  const encodedResult = useMemo(
    () => (hasAgents ? encodeHubShareCode(exportBundle) : { ok: false as const, error: pick('请先勾选至少 1 位员工或 1 个专家群', 'Select at least 1 employee or squad') }),
    [exportBundle, hasAgents, pick],
  );
  const canCopyExport = hasAgents && secretFindings.length === 0 && encodedResult.ok;

  const parsedImport = useMemo(() => (importText.trim() ? parseHubImportInput(importText) : null), [importText]);
  const previewSkills = useMemo(
    () => (parsedImport?.ok ? [...new Set(parsedImport.bundle.agents.flatMap((a) => a.profile?.boundSkills ?? []))] : []),
    [parsedImport],
  );
  const missingSkills = useMemo(
    () => new Set(getMissingOfficialSkills(previewSkills, installedOfficialSkills)),
    [previewSkills, installedOfficialSkills],
  );

  const handleCopy = async (mode: 'code' | 'json') => {
    if (!canCopyExport || !encodedResult.ok) return;
    const ok = await copyTextWithFallback(mode === 'code' ? encodedResult.code : JSON.stringify(exportBundle, null, 2));
    if (!ok) return;
    setCopiedMode(mode);
    window.setTimeout(() => setCopiedMode(null), 1600);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" data-testid="hub-share-import-panel">
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/40 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-[var(--ink)]">{pick('生成脱敏分享码（当前空间）', 'Generate Sanitized Share Code')}</h3>
          <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">MUSEDESK-HUB-V1</span>
        </div>
        <p className="text-[11px] text-[var(--ink-2)]">
          {pick('仅保留人设、指令、官方 Skill 与群流水线；自动剥离本机路径、密钥、聊天记录与空间规矩。', 'Exports persona, instructions, official skills & squad pipelines only. Strips paths, secrets & chat logs.')}
        </p>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`选择员工 (${selectedAgentIds.length}/${agents.length})`, `Employees (${selectedAgentIds.length}/${agents.length})`)}</div>
          {agents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--sep)] px-3 py-2 text-[11px] text-[var(--ink-2)]">{pick('当前空间暂无可分享的 AI 员工', 'No employees in this workspace')}</div>
          ) : (
            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {agents.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onToggleAgent(a.id)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    selectedAgentIds.includes(a.id)
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {groups.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`附带专家群 (${selectedGroupIds.length}/${groups.length})`, `Squads (${selectedGroupIds.length}/${groups.length})`)}</div>
            <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onToggleGroup(g)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    selectedGroupIds.includes(g.id)
                      ? 'border-emerald-500/60 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  {g.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {secretFindings.length > 0 && (
          <div data-testid="hub-secret-alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-700 dark:text-rose-300">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="inline-flex items-center gap-1"><AlertTriangle size={13} />{pick(`检测到 ${secretFindings.length} 处敏感信息，已阻断导出`, `${secretFindings.length} sensitive item(s) blocked`)}</span>
              <button type="button" data-testid="hub-redact-btn" onClick={onRedactOnce} className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700">
                {pick('一键打码并生成分享码', 'Redact & Unlock')}
              </button>
            </div>
            <div className="mt-1 truncate text-[10px] opacity-85">{secretFindings.slice(0, 3).map((f) => `${f.field}: ${f.sample}`).join(' · ')}</div>
          </div>
        )}

        {encodedResult.ok ? (
          <textarea readOnly rows={3} data-testid="hub-share-code-output" value={encodedResult.code} className="w-full resize-none rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-2 font-mono text-[10px] text-[var(--ink)]" />
        ) : secretFindings.length === 0 ? (
          <div className="rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-2 text-[11px] text-[var(--ink-2)]">{encodedResult.error}</div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-testid="hub-copy-code-btn" disabled={!canCopyExport} onClick={() => handleCopy('code')} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
            {copiedMode === 'code' ? <Check size={13} /> : <Copy size={13} />}
            {copiedMode === 'code' ? pick('已复制分享码', 'Code Copied') : pick('复制分享码', 'Copy Share Code')}
          </button>
          <button type="button" data-testid="hub-copy-json-btn" disabled={!canCopyExport} onClick={() => handleCopy('json')} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45">
            {copiedMode === 'json' ? <Check size={13} /> : <Copy size={13} />}
            {pick('复制 JSON', 'Copy JSON')}
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/40 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-[var(--ink)]">{pick('粘贴分享码 / JSON 导入', 'Import Share Code or JSON')}</h3>
          <span className="text-[10px] text-[var(--ink-2)]">HUB-V1 · EMP-V1 · JSON</span>
        </div>
        <textarea
          rows={4}
          data-testid="hub-import-textarea"
          value={importText}
          onChange={(e) => onImportTextChange(e.target.value)}
          placeholder={pick('粘贴 MUSEDESK-HUB-V1:... / MUSEDESK-EMP-V1:... 或班底 JSON', 'Paste MUSEDESK-HUB-V1: / MUSEDESK-EMP-V1: or JSON')}
          className="w-full resize-none rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-2.5 font-mono text-[11px] text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
        />

        {parsedImport && !parsedImport.ok && (
          <div data-testid="hub-import-parse-error" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300">{parsedImport.error}</div>
        )}

        {parsedImport?.ok && (
          <div data-testid="hub-import-preview" className="space-y-2 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-bold text-[var(--ink)]">{parsedImport.bundle.bundleName}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                <ShieldCheck size={11} />
                {pick('已强降级为手动审批', 'Safe Ask Mode')}
              </span>
            </div>
            <div className="text-[var(--ink-2)]">
              {pick(`${parsedImport.bundle.agents.length} 位成员（${parsedImport.bundle.agents.map((a) => a.name).join('、')}）· ${parsedImport.bundle.groups.length} 个专家群`, `${parsedImport.bundle.agents.length} member(s) · ${parsedImport.bundle.groups.length} squad(s)`)}
              {parsedImport.bundle.groups.length > 0 && ` (${parsedImport.bundle.groups.map((g) => `${g.name}${g.workflow ? ` ${g.workflow.steps.length}步` : ''}`).join(' / ')})`}
            </div>
            {previewSkills.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {previewSkills.map((sk) => (
                  <span key={sk} className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${missingSkills.has(sk) ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
                    {sk}{missingSkills.has(sk) ? pick('（本机未装，不影响雇佣）', ' (not installed)') : ''}
                  </span>
                ))}
              </div>
            )}
            {parsedImport.warnings.length > 0 && (
              <div className="space-y-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                {parsedImport.warnings.map((w) => <div key={w}>• {w}</div>)}
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          data-testid="hub-import-submit-btn"
          disabled={!parsedImport?.ok || !hostOnline || importing}
          onClick={() => parsedImport?.ok && onImportBundle(parsedImport.bundle, 'custom-import')}
          className="mt-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {importing ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
          {pick(`1 键导入到「${workspaceName}」`, `Import to ${workspaceName}`)}
        </button>
      </div>
    </div>
  );
}
