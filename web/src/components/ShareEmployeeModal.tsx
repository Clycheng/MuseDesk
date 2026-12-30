import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, ShieldCheck, X } from 'lucide-react';
import {
  buildShareableEmployeeDraft,
  encodeEmployeeShareCode,
  redactEmployeeShareDraft,
  scanEmployeeShareRisks,
  type ShareableEmployeePayload,
} from '@/lib/employeeShare';
import { downloadEmployeeCardPng, renderEmployeeCardSvg } from '@/lib/employeeCardCanvas';
import { useT } from '@/lib/i18n';
import type { Agent, Skill } from '@/types/musedesk';
import { copyShareCodeWithFallback, ShareEmployeeCodePanel } from './ShareEmployeeCodePanel';
import { ShareEmployeeRiskAndEditor } from './ShareEmployeeRiskAndEditor';

export interface ShareEmployeeModalProps {
  open: boolean;
  onClose: () => void;
  agent: Agent | null;
  greeting?: string;
  officialSkills?: Skill[];
}

export function ShareEmployeeModal({ open, onClose, agent, greeting, officialSkills }: ShareEmployeeModalProps) {
  const { locale, pick } = useT();
  const [draft, setDraft] = useState<ShareableEmployeePayload | null>(null);
  const [skippedPrivateCount, setSkippedPrivateCount] = useState(0);
  const [showManualEdit, setShowManualEdit] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const initKeyRef = useRef('');
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCopiedTimer = () => {
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  useEffect(() => () => clearCopiedTimer(), []);

  const officialIds = useMemo(
    () => officialSkills?.filter((s) => s.source === 'official').map((s) => s.name),
    [officialSkills],
  );

  useEffect(() => {
    if (!open || !agent) {
      initKeyRef.current = '';
      clearCopiedTimer();
      setCopied(false);
      return;
    }
    if (initKeyRef.current === agent.id) return;
    initKeyRef.current = agent.id;
    clearCopiedTimer();
    const built = buildShareableEmployeeDraft(
      { name: agent.name, role: agent.role, grad: agent.grad, profile: agent.profile, greeting: greeting || '' },
      officialIds && officialIds.length > 0 ? officialIds : undefined,
    );
    setDraft(built.draft);
    setSkippedPrivateCount(built.skippedPrivateSkillCount);
    setShowManualEdit(false);
    setCopied(false);
    setCopyFallback(false);
  }, [open, agent, greeting, officialIds]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const findings = useMemo(() => (draft ? scanEmployeeShareRisks(draft) : []), [draft]);
  const hasRisks = findings.length > 0;
  const shareCode = useMemo(() => (draft ? encodeEmployeeShareCode(draft) : ''), [draft]);
  const svgMarkup = useMemo(() => (draft ? renderEmployeeCardSvg(draft, { locale }) : ''), [draft, locale]);
  const codeSizeKB = useMemo(() => {
    if (!shareCode) return '0.0';
    return (new TextEncoder().encode(shareCode).length / 1024).toFixed(1);
  }, [shareCode]);

  if (!open || !agent || !draft || typeof document === 'undefined') return null;

  const handleRedactAll = () => {
    setDraft((prev) => (prev ? redactEmployeeShareDraft(prev, locale) : prev));
  };

  const handleCopyCode = async () => {
    if (hasRisks || !shareCode) return;
    const ok = await copyShareCodeWithFallback(shareCode);
    if (ok) {
      clearCopiedTimer();
      setCopied(true);
      setCopyFallback(false);
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 2000);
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
          <div className="order-1 flex min-w-0 flex-col gap-4 md:order-2">
            <ShareEmployeeRiskAndEditor
              draft={draft}
              findings={findings}
              hasRisks={hasRisks}
              showManualEdit={showManualEdit}
              pick={pick}
              onRedactAll={handleRedactAll}
              onToggleManualEdit={() => setShowManualEdit((v) => !v)}
              onChangeDraft={setDraft}
            />
            <ShareEmployeeCodePanel
              shareCode={shareCode}
              codeSizeKB={codeSizeKB}
              hasRisks={hasRisks}
              copied={copied}
              copyFallback={copyFallback}
              pick={pick}
              onCopyCode={handleCopyCode}
            />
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
