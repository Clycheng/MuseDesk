import { AlertTriangle, Check, Copy, Download, Loader2, ShieldCheck, Upload } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';
import type { SecretFinding, TeamBundleValidationResult } from './teamBundleSchema';

export interface TeamBundleImportResult {
  createdAgentIds: string[];
  createdGroupIds: string[];
  importedRuleCount: number;
  warnings: string[];
}

export interface TeamBundleExportTabProps {
  bundleName: string;
  onChangeBundleName: (val: string) => void;
  description: string;
  onChangeDescription: (val: string) => void;
  agents: Agent[];
  selectedAgentIds: string[];
  onToggleAgent: (id: string) => void;
  groups: Thread[];
  selectedGroupIds: string[];
  onToggleGroup: (id: string) => void;
  includeRules: boolean;
  onChangeIncludeRules: (checked: boolean) => void;
  secretFindings: SecretFinding[];
  onRedact: () => void;
  exportAgentCount: number;
  copied: boolean;
  onCopyJson: () => void;
  onDownloadJson: () => void;
}

const pillCls = (checked: boolean) =>
  `rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${checked ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-[var(--accent)]/40' : 'bg-[var(--fill-2)] text-[var(--ink-2)] ring-transparent'}`;

export function TeamBundleExportTab(p: TeamBundleExportTabProps) {
  const { pick } = useT();
  return (
    <>
      <div className="flex items-start gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-[#065f46] dark:text-[#a7f3d0]">
        <ShieldCheck size={15} className="mt-0.5 shrink-0" />
        <span>{pick('已自动剥离 API Key、本机绝对路径、历史聊天记录、交付物、跨群信任白名单与权限提权位；纯本地导出不经过任何云端模板库。', 'API keys, local paths, chat history, deliverables, and admin flags are stripped automatically.')}</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <input value={p.bundleName} maxLength={48} onChange={(e) => p.onChangeBundleName(e.target.value)} placeholder={pick('班底名称', 'Bundle name')} className="h-9 rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
        <input value={p.description} maxLength={240} onChange={(e) => p.onChangeDescription(e.target.value)} placeholder={pick('一句话简介（可选）', 'Short description (optional)')} className="h-9 rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
      </div>
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`成员（已选 ${p.selectedAgentIds.length}/${p.agents.length}）`, `Agents (${p.selectedAgentIds.length}/${p.agents.length})`)}</div>
        <div className="flex flex-wrap gap-1.5">
          {p.agents.map((a) => (
            <button key={a.id} type="button" onClick={() => p.onToggleAgent(a.id)} className={pillCls(p.selectedAgentIds.includes(a.id))}>
              {a.name}{a.role ? ` · ${a.role}` : ''}
            </button>
          ))}
        </div>
      </div>
      {p.groups.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`群聊与工作流（已选 ${p.selectedGroupIds.length}/${p.groups.length}）`, `Groups (${p.selectedGroupIds.length}/${p.groups.length})`)}</div>
          <div className="flex flex-wrap gap-1.5">
            {p.groups.map((g) => (
              <button key={g.id} type="button" onClick={() => p.onToggleGroup(g.id)} className={pillCls(p.selectedGroupIds.includes(g.id))}>
                {g.name}{g.workflow ? ` (${g.workflow.steps.length}步)` : ''}
              </button>
            ))}
          </div>
        </div>
      )}
      <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--fill-2)] px-3 py-2 text-xs text-[var(--ink)]">
        <input type="checkbox" data-testid="bundle-include-rules" checked={p.includeRules} onChange={(e) => p.onChangeIncludeRules(e.target.checked)} />
        <span>{pick('附带当前空间活跃规矩（默认关闭，勾选前请确认无隐私信息）', 'Include active workspace rules (off by default)')}</span>
      </label>
      {p.secretFindings.length > 0 && (
        <div data-testid="bundle-secret-warning" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{pick(`在自由文本中检测到 ${p.secretFindings.length} 处疑似密钥/邮箱/本机路径（如 ${p.secretFindings[0].sample}），建议先一键脱敏。`, `Detected ${p.secretFindings.length} possible secrets/paths in free text.`)}</span>
          </div>
          <button type="button" data-testid="bundle-redact-btn" onClick={p.onRedact} className="rounded-full bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white">
            {pick('一键打码脱敏', 'Redact All')}
          </button>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" data-testid="bundle-copy-btn" disabled={p.exportAgentCount === 0} onClick={p.onCopyJson} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink)] disabled:opacity-45">
          {p.copied ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
          <span>{p.copied ? pick('已复制 JSON', 'Copied') : pick('一键复制 JSON', 'Copy JSON')}</span>
        </button>
        <button type="button" data-testid="bundle-download-btn" disabled={p.exportAgentCount === 0} onClick={p.onDownloadJson} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0071e3] px-4 text-xs font-semibold text-white disabled:opacity-45">
          <Download size={13} />
          <span>{pick('下载 .musedesk-team.json', 'Download JSON')}</span>
        </button>
      </div>
    </>
  );
}

export interface TeamBundleImportTabProps {
  importJson: string;
  onChangeImportJson: (val: string) => void;
  onFileUpload: (file?: File) => void;
  validation: TeamBundleValidationResult;
  workspaceName: string;
  readyEngines: Array<{ engine: string; displayName?: string }>;
  targetEngine: string;
  onChangeTargetEngine: (val: string) => void;
  importError: string | null;
  importResult: TeamBundleImportResult | null;
  importing: boolean;
  hostOnline: boolean;
  onImport: () => void;
}

export function TeamBundleImportTab(p: TeamBundleImportTabProps) {
  const { pick } = useT();
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('粘贴班底 JSON 或上传 .json 文件', 'Paste JSON or upload file')}</span>
        <label className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)]">
          <Upload size={11} />
          <span>{pick('选择文件', 'Upload .json')}</span>
          <input type="file" accept=".json,application/json" className="hidden" onChange={(e) => p.onFileUpload(e.target.files?.[0])} />
        </label>
      </div>
      <textarea
        data-testid="bundle-import-textarea"
        rows={5}
        value={p.importJson}
        onChange={(e) => p.onChangeImportJson(e.target.value)}
        placeholder='{"schemaVersion":1,"kind":"musedesk.team_bundle",...}'
        className="w-full rounded-xl bg-[var(--fill-2)] p-3 font-mono text-[11.5px] outline-none focus:ring-2 focus:ring-[var(--accent)]"
      />
      {p.importJson.trim() && !p.validation.ok && (
        <div role="alert" data-testid="bundle-import-invalid" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">
          {p.validation.error}
        </div>
      )}
      {p.validation.ok && (
        <div data-testid="bundle-import-preview" className="space-y-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)] p-3.5 text-xs">
          <div className="font-bold text-[var(--ink)]">{p.validation.bundle.bundleName}</div>
          {p.validation.bundle.description && <p className="text-[var(--ink-2)]">{p.validation.bundle.description}</p>}
          <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-[var(--ink-2)]">
            <span className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5">{pick(`${p.validation.bundle.agents.length} 位成员`, `${p.validation.bundle.agents.length} agents`)}</span>
            <span className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5">{pick(`${p.validation.bundle.groups.length} 个群聊`, `${p.validation.bundle.groups.length} groups`)}</span>
            <span className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5">{pick(`${p.validation.bundle.workspaceRules?.length ?? 0} 条附带规矩`, `${p.validation.bundle.workspaceRules?.length ?? 0} rules`)}</span>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">{pick(`目标空间：${p.workspaceName}`, `Target: ${p.workspaceName}`)}</span>
          </div>
          {p.readyEngines.length > 0 && (
            <div className="flex items-center gap-2 pt-1">
              <span className="text-[11px] text-[var(--ink-2)]">{pick('绑定本机就绪引擎：', 'Bind engine:')}</span>
              <select value={p.targetEngine} onChange={(e) => p.onChangeTargetEngine(e.target.value)} className="h-7 rounded-lg bg-[var(--surface-solid)] px-2 text-xs outline-none">
                <option value="">{pick('自动选择本机首个就绪引擎', 'Auto (first ready engine)')}</option>
                {p.readyEngines.map((e) => (
                  <option key={e.engine} value={e.engine}>{e.displayName || e.engine}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}
      {p.importError && <div role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{p.importError}</div>}
      {p.importResult && (
        <div data-testid="bundle-import-success" className="space-y-1 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          <div className="font-semibold">{pick(`导入成功：新建 ${p.importResult.createdAgentIds.length} 位成员、${p.importResult.createdGroupIds.length} 个群聊、${p.importResult.importedRuleCount} 条空间规矩`, 'Import succeeded')}</div>
          {p.importResult.warnings.length > 0 && <div className="text-[11px] opacity-90">{p.importResult.warnings.join('；')}</div>}
        </div>
      )}
      <div className="flex justify-end pt-1">
        <button type="button" data-testid="bundle-import-submit-btn" disabled={p.importing || !p.hostOnline || !p.validation.ok} onClick={p.onImport} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0071e3] px-4 text-xs font-semibold text-white disabled:opacity-45">
          {p.importing && <Loader2 size={13} className="animate-spin" />}
          <span>{p.importing ? pick('正在导入…', 'Importing…') : pick('一键导入到当前空间', 'Import into Workspace')}</span>
        </button>
      </div>
    </>
  );
}
