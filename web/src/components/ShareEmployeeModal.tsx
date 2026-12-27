import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  buildShareableEmployeeDraft,
  encodeEmployeeShareCode,
  redactEmployeeShareDraft,
  scanEmployeeShareRisks,
  type ShareDraftField,
  type ShareRiskCategory,
  type ShareableEmployeePayload,
} from '@/lib/employeeShare';
import { downloadEmployeeCardPng, renderEmployeeCardSvg } from '@/lib/employeeCardCanvas';
import { useT } from '@/lib/i18n';
import type { Agent, Skill } from '@/types/musedesk';

interface ShareEmployeeModalProps {
  open: boolean;
  onClose: () => void;
  agent: Agent | null;
  greeting?: string;
  officialSkills?: Skill[];
}

function categoryLabel(cat: ShareRiskCategory, pick: (zh: string, en: string) => string): string {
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

function fieldLabel(field: ShareDraftField, pick: (zh: string, en: string) => string): string {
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

export function ShareEmployeeModal({
  open,
  onClose,
  agent,
  greeting,
  officialSkills,
}: ShareEmployeeModalProps) {
  const { locale, pick } = useT();
  const [draft, setDraft] = useState<ShareableEmployeePayload | null>(null);
  const [skippedPrivateCount, setSkippedPrivateCount] = useState(0);
  const [showManualEdit, setShowManualEdit] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const initKeyRef = useRef('');

  const officialIds = useMemo(
    () =>
      officialSkills
        ?.filter((s) => s.source === 'official')
        .map((s) => s.name),
    [officialSkills],
  );

  useEffect(() => {
    if (!open || !agent) {
      initKeyRef.current = '';
      return;
    }
    if (initKeyRef.current === agent.id) return;
    initKeyRef.current = agent.id;
    const built = buildShareableEmployeeDraft(
      {
        name: agent.name,
        role: agent.role,
        grad: agent.grad,
        profile: agent.profile,
        greeting: greeting || '',
      },
      officialIds && officialIds.length > 0 ? officialIds : undefined,
    );
    setDraft(built.draft);
    setSkippedPrivateCount(built.skippedPrivateSkillCount);
    setShowManualEdit(false);
    setCopied(false);
    setCopyFallback(false);
  }, [open, agent, greeting, officialIds]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const findings = useMemo(() => (draft ? scanEmployeeShareRisks(draft) : []), [draft]);
  const hasRisks = findings.length > 0;

  const shareCode = useMemo(() => {
    if (!draft) return '';
    return encodeEmployeeShareCode(draft);
  }, [draft]);

  const svgMarkup = useMemo(() => {
    if (!draft) return '';
    return renderEmployeeCardSvg(draft, { locale });
  }, [draft, locale]);

  const codeSizeKB = useMemo(() => {
    if (!shareCode) return '0.0';
    const bytes = new TextEncoder().encode(shareCode).length;
    return (bytes / 1024).toFixed(1);
  }, [shareCode]);

  if (!open || !agent || !draft || typeof document === 'undefined') return null;

  const handleRedactAll = () => {
    setDraft((prev) => (prev ? redactEmployeeShareDraft(prev, locale) : prev));
  };

  const handleCopyCode = async () => {
    if (hasRisks || !shareCode) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareCode);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = shareCode;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      setCopyFallback(false);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      setCopyFallback(true);
    }
  };

  const handleDownloadPng = async () => {
    if (hasRisks || !svgMarkup || downloading) return;
    setDownloading(true);
    try {
      await downloadEmployeeCardPng(svgMarkup, draft.name);
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="share-employee-modal"
        role="dialog"
        aria-modal="true"
        aria-label={pick(`分享 AI 员工名片 · ${draft.name}`, `Share AI Employee Card · ${draft.name}`)}
        className="flex max-h-[92dvh] w-full max-w-[820px] flex-col overflow-hidden rounded-t-[24px] bg-[var(--surface-solid)] shadow-2xl ring-1 ring-black/10 sm:max-h-[90vh] sm:rounded-[28px] dark:ring-white/12"
      >
        {/* Top header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--sep)] px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[16px] font-bold text-[var(--ink)]">
                {pick(`分享 AI 员工名片 · ${draft.name}`, `Share AI Employee Card · ${draft.name}`)}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                {pick('纯本地生成 · 不上传云端', 'Generated locally · Never uploaded')}
              </span>
            </div>
            <p className="mt-1 text-[12px] text-[var(--ink-2)]">
              {pick(
                '已自动剔除工作目录、对话记忆、电脑配置及本机私有技能',
                'Workspace paths, chat memory, computer config, and private skills are stripped automatically',
              )}
            </p>
            {skippedPrivateCount > 0 && (
              <div className="mt-1.5 inline-flex rounded-lg bg-[var(--fill-2)] px-2.5 py-1 text-[11px] text-[var(--ink-2)]">
                {pick(
                  `已自动跳过 ${skippedPrivateCount} 项本机私有或专属技能，仅保留 ${draft.officialSkills.length} 项官方能力`,
                  `Skipped ${skippedPrivateCount} local private or custom skill(s); keeping ${draft.officialSkills.length} official skill(s)`,
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Mobile single-column (security first), Desktop 2-column (card left, security+code right) */}
        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-[310px_1fr]">
          {/* Right column on desktop / First on mobile: Security panel + Share Code */}
          <div className="order-1 flex min-w-0 flex-col gap-4 md:order-2">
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
                      <div className="mt-0.5 break-all text-[11.5px] text-[var(--ink-2)]">
                        “{f.snippet}”
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="share-redact-all-btn"
                    onClick={handleRedactAll}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:opacity-95 dark:bg-[#0068d6]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{pick('一键全部脱敏', 'Redact All')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowManualEdit((v) => !v)}
                    className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]"
                  >
                    <span>{pick('展开手动编辑', 'Edit Manually')}</span>
                    {showManualEdit ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div
                data-testid="share-security-panel"
                className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 dark:bg-emerald-500/15"
              >
                <div
                  data-testid="share-security-pass"
                  className="flex items-center justify-between gap-2"
                >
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
                    onClick={() => setShowManualEdit((v) => !v)}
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
                  <label className="mb-1 block font-semibold text-[var(--ink)]">
                    {pick('简介', 'Summary')}
                  </label>
                  <input
                    type="text"
                    value={draft.summary}
                    onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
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
                    onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                    className="w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-[var(--ink)]">
                    {pick('报到语', 'Greeting')}
                  </label>
                  <textarea
                    rows={2}
                    value={draft.greeting}
                    onChange={(e) => setDraft({ ...draft, greeting: e.target.value })}
                    className="w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
            )}

            {/* Offline share code section */}
            <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/65 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--ink)]">
                  {pick(`离线分享口令（约 ${codeSizeKB} KB）`, `Offline Share Code (~${codeSizeKB} KB)`)}
                </span>
                <span className="text-[11px] text-[var(--ink-2)]">CRC32</span>
              </div>
              <textarea
                readOnly
                rows={4}
                value={hasRisks ? pick('请先完成隐私脱敏后生成分享口令', 'Redact privacy risks to unlock share code') : shareCode}
                className="mt-2 w-full resize-none break-all rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--ink-2)] outline-none"
              />
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="share-copy-code-btn"
                  disabled={hasRisks}
                  onClick={handleCopyCode}
                  className="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>
                    {hasRisks
                      ? pick('请先完成脱敏', 'Redact First')
                      : copied
                        ? pick('已复制口令', 'Share Code Copied')
                        : pick('复制分享口令', 'Copy Share Code')}
                  </span>
                </button>
              </div>
              {copyFallback && (
                <p className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                  {pick('自动复制受限，请直接全选上方口令手动复制。', 'Auto-copy blocked—please select and copy the code above.')}
                </p>
              )}
              <p className="mt-2.5 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                {pick(
                  '建议把名片图和口令一起发给好友，对方在寻人桌面粘贴口令即可 10 秒复刻。',
                  'Share both the card image and code—friends can paste the code in Talent Studio to clone in 10s.',
                )}
              </p>
            </div>
          </div>

          {/* Left column on desktop / Second on mobile: Apple-style SVG Card Preview + PNG Download */}
          <div className="order-2 flex flex-col items-center gap-3 md:order-1">
            <div
              data-testid="share-card-svg"
              className={`w-full max-w-[300px] overflow-hidden rounded-[22px] shadow-[0_10px_30px_rgba(0,0,0,0.08)] ring-1 ring-black/8 transition ${
                hasRisks ? 'opacity-65 grayscale-[30%]' : ''
              }`}
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
            <button
              type="button"
              data-testid="share-download-png-btn"
              disabled={hasRisks || downloading}
              onClick={handleDownloadPng}
              className="inline-flex h-10 w-full max-w-[300px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {hasRisks
                  ? pick('下载名片图（PNG）· 请先脱敏', 'Download Card (PNG) · Locked')
                  : downloading
                    ? pick('正在导出高清图…', 'Exporting PNG…')
                    : pick('下载名片图（PNG）', 'Download Card (PNG)')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
