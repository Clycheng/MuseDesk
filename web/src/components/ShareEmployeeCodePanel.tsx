import { Check, Copy } from 'lucide-react';

export interface ShareEmployeeCodePanelProps {
  shareCode: string;
  codeSizeKB: string;
  hasRisks: boolean;
  copied: boolean;
  copyFallback: boolean;
  pick: (zh: string, en: string) => string;
  onCopyCode: () => void;
}

export async function copyShareCodeWithFallback(text: string): Promise<boolean> {
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    let appended = false;
    const ta = document.createElement('textarea');
    try {
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      appended = true;
      ta.select();
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    } finally {
      if (appended) document.body.removeChild(ta);
    }
  }
  return ok;
}

export function ShareEmployeeCodePanel({
  shareCode,
  codeSizeKB,
  hasRisks,
  copied,
  copyFallback,
  pick,
  onCopyCode,
}: ShareEmployeeCodePanelProps) {
  return (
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
          onClick={onCopyCode}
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
  );
}
