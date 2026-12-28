import { useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { buildClaudeInstallCommand } from './claudeInstallCmd';

export interface ClaudeInstallBannerProps {
  hostOnline: boolean;
  onRefreshStatus?: () => void;
}

export function ClaudeInstallBanner({ hostOnline, onRefreshStatus }: ClaudeInstallBannerProps) {
  const { pick } = useT();
  const [useMirror, setUseMirror] = useState(true);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const installCmd = buildClaudeInstallCommand(useMirror);

  const handleCopyInstall = async () => {
    const ok = await copyTextWithFallback(installCmd);
    if (!ok) return;
    setCopiedCmd(true);
    window.setTimeout(() => setCopiedCmd(false), 1600);
  };

  return (
    <div data-testid="claude-install-banner" className="space-y-2 rounded-xl bg-[var(--surface-solid)] p-3 ring-1 ring-black/6 dark:ring-white/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11.5px] font-semibold text-[var(--ink)]">
          {pick('无需 Anthropic 账号，装好本机 claude 即可填国产 Key 开团', 'No Anthropic login needed—install Claude CLI locally to run compatible keys')}
        </span>
        <div className="inline-flex rounded-full bg-[var(--fill)] p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            data-testid="install-source-mirror"
            onClick={() => setUseMirror(true)}
            className={`rounded-full px-2.5 py-0.5 ${useMirror ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}
          >
            {pick('国内镜像加速', 'China Mirror')}
          </button>
          <button
            type="button"
            data-testid="install-source-official"
            onClick={() => setUseMirror(false)}
            className={`rounded-full px-2.5 py-0.5 ${!useMirror ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}
          >
            {pick('官方源', 'Official npm')}
          </button>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#12141c] px-3 py-2 text-[11.5px] text-zinc-100">
        <code data-testid="claude-install-command" className="min-w-0 flex-1 truncate font-mono">
          {installCmd}
        </code>
        <button
          type="button"
          onClick={handleCopyInstall}
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[10.5px] font-semibold hover:bg-white/20"
        >
          {copiedCmd ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
          <span>{copiedCmd ? pick('已复制', 'Copied') : pick('复制命令', 'Copy')}</span>
        </button>
      </div>
      {onRefreshStatus && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!hostOnline}
            onClick={onRefreshStatus}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--accent)] disabled:opacity-45"
          >
            <RefreshCw size={11} />
            <span>{pick('我已安装，重新检测', 'Installed — Re-check')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
