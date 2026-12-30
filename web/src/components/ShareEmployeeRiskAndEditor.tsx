import { AlertTriangle, ChevronDown, ChevronUp, ShieldCheck, Sparkles } from 'lucide-react';
import type {
  ShareDraftField,
  ShareRiskCategory,
  ShareRiskFinding,
  ShareableEmployeePayload,
} from '@/lib/employeeShare';

export interface ShareEmployeeRiskAndEditorProps {
  draft: ShareableEmployeePayload;
  findings: ShareRiskFinding[];
  hasRisks: boolean;
  showManualEdit: boolean;
  pick: (zh: string, en: string) => string;
  onRedactAll: () => void;
  onToggleManualEdit: () => void;
  onChangeDraft: (next: ShareableEmployeePayload) => void;
}

export function categoryLabel(cat: ShareRiskCategory, pick: (zh: string, en: string) => string): string {
  switch (cat) {
    case 'api_key':
      return pick('密钥或令牌', 'API Key / Token');
    case 'email':
      return pick('电子邮箱', 'Email Address');
    case 'phone':
      return pick('手机号或电话', 'Phone Number');
    case 'local_path':
      return pick('本机绝对路径', 'Local File Path');
    case 'private_ip':
      return pick('内网或本地 IP', 'Private / Loopback IP');
    case 'secret_kv':
      return pick('疑似密码字段', 'Inline Secret / Password');
  }
}

export function fieldLabel(field: ShareDraftField, pick: (zh: string, en: string) => string): string {
  switch (field) {
    case 'name':
      return pick('姓名', 'Name');
    case 'role':
      return pick('岗位', 'Role');
    case 'summary':
      return pick('简介', 'Summary');
    case 'strengths':
      return pick('擅长标签', 'Strengths');
    case 'redLines':
      return pick('核心红线', 'Core Rules');
    case 'instructions':
      return pick('工作规程', 'Instructions');
    case 'examplePrompts':
      return pick('示例派活', 'Example Prompts');
    case 'greeting':
      return pick('报到语', 'Greeting');
  }
}

export function ShareEmployeeRiskAndEditor({
  draft,
  findings,
  hasRisks,
  showManualEdit,
  pick,
  onRedactAll,
  onToggleManualEdit,
  onChangeDraft,
}: ShareEmployeeRiskAndEditorProps) {
  return (
    <>
      {/* Security check panel */}
      {hasRisks ? (
        <div
          data-testid="share-security-panel"
          role="alert"
          className="rounded-2xl border border-red-500/35 bg-[#fef2f2] p-3.5 dark:border-red-500/35 dark:bg-[#2f1517]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#991b1b] dark:text-[#fca5a5]" />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-bold text-[#991b1b] dark:text-[#fca5a5]">
                {pick(
                  `发现 ${findings.length} 处可能泄露隐私的内容，已暂停导出`,
                  `Found ${findings.length} potential privacy risks. Export paused.`,
                )}
              </div>
            </div>
          </div>

          <ul className="mt-2.5 max-h-40 space-y-1.5 overflow-y-auto pr-1 text-[12px]">
            {findings.map((f) => (
              <li
                key={f.id}
                className="rounded-xl bg-[var(--surface-solid)]/90 px-2.5 py-1.5 text-[var(--ink)]"
              >
                <span className="font-semibold">{fieldLabel(f.field, pick)}</span>{' '}
                <span className="rounded bg-[#fee2e2] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#991b1b] dark:bg-[#3a1618] dark:text-[#fca5a5]">
                  {categoryLabel(f.category, pick)}
                </span>
                <div className="mt-0.5 break-all text-[11.5px] text-[var(--ink-2)]">“{f.snippet}”</div>
              </li>
            ))}
          </ul>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="share-redact-all-btn"
              onClick={onRedactAll}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:opacity-95 dark:bg-[#0068d6]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{pick('一键全部脱敏', 'Redact All')}</span>
            </button>
            <button
              type="button"
              onClick={onToggleManualEdit}
              className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]"
            >
              <span>{pick('展开手动编辑', 'Edit Manually')}</span>
              {showManualEdit ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      ) : (
        <div
          data-testid="share-security-panel"
          className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 dark:bg-emerald-500/15"
        >
          <div data-testid="share-security-pass" className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-emerald-800 dark:text-emerald-300">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>
                {pick(
                  '安全自检已通过 · 未发现密钥、邮箱、手机号或本机路径',
                  'Security check passed · No keys, emails, phones, or local paths detected',
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleManualEdit}
              className="shrink-0 cursor-pointer text-[11.5px] font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
            >
              {showManualEdit ? pick('收起编辑', 'Hide edit') : pick('微调副本', 'Edit copy')}
            </button>
          </div>
        </div>
      )}

      {/* Optional manual edit of the export copy (never mutates original local agent) */}
      {showManualEdit && (
        <div className="space-y-2.5 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/60 p-3.5 text-xs">
          <div className="text-[11.5px] font-semibold text-[var(--ink-2)]">
            {pick(
              '仅调整本次导出的名片副本，不会改动本机原员工档案',
              'Edits apply only to this export copy and never change your local employee',
            )}
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[var(--ink)]">{pick('简介', 'Summary')}</label>
            <input
              type="text"
              value={draft.summary}
              onChange={(e) => onChangeDraft({ ...draft, summary: e.target.value })}
              className="w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[var(--ink)]">
              {pick('工作规程', 'Instructions')}
            </label>
            <textarea
              rows={4}
              value={draft.instructions}
              onChange={(e) => onChangeDraft({ ...draft, instructions: e.target.value })}
              className="w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[var(--ink)]">{pick('报到语', 'Greeting')}</label>
            <textarea
              rows={2}
              value={draft.greeting}
              onChange={(e) => onChangeDraft({ ...draft, greeting: e.target.value })}
              className="w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>
      )}
    </>
  );
}
