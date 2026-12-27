import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, Server, ShieldCheck, Terminal } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtCountdown } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import {
  detectDefaultInstallPlatform,
  resolveInstallCommand,
  type InstallPlatform,
} from '@/lib/installPlatform';
import type { UIMode } from '@/lib/uiMode';
import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import { ModalShell } from '@/components/ModalShell';
import type { PairCodeResponse } from '@/types/musedesk';

export function AddHostWizardModal({
  open,
  onClose,
  existingHostIds,
  uiMode = 'geek',
  onPaired,
  onCreateAgent,
}: {
  open: boolean;
  onClose: () => void;
  existingHostIds: string[];
  uiMode?: UIMode;
  onPaired: (hostId: string) => Promise<void>;
  onCreateAgent: () => void;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [pair, setPair] = useState<PairCodeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [platform, setPlatform] = useState<InstallPlatform>(() => detectDefaultInstallPlatform());
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const [countdown, setCountdown] = useState('10:00');
  const [pairedName, setPairedName] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  const resetCopyState = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopied(false);
    setCopyFallback(false);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadCode = useCallback(async () => {
    setLoading(true);
    setError('');
    setPairedName('');
    resetCopyState();
    const r = await api.createPairCode();
    setLoading(false);
    if (!r.ok || !r.data.code) {
      setError(r.data.message || pickRef.current('获取配对码失败', 'Failed to generate pair code'));
      return;
    }
    setPair(r.data);
    setCountdown(fmtCountdown(r.data.expiresAt));
  }, [resetCopyState]);

  useEffect(() => {
    if (open) {
      setPlatform(detectDefaultInstallPlatform());
      resetCopyState();
      setCopyAnnouncement('');
      void loadCode();
    } else {
      setPair(null);
      resetCopyState();
    }
  }, [open, loadCode, resetCopyState]);

  useEffect(() => {
    if (!open || !pair || pairedName) return;
    const before = new Set(existingHostIds);
    let sec = 0;
    let busy = false;
    const id = window.setInterval(async () => {
      sec += 1;
      setCountdown(fmtCountdown(pair.expiresAt));
      if (sec % 2 === 0 && !busy) {
        busy = true;
        try {
          const hs = await api.listHosts();
          const added = hs.ok ? hs.data.hosts?.find((h) => !before.has(h.id)) : undefined;
          if (added) {
            window.clearInterval(id);
            setPairedName(added.name);
            await onPaired(added.id);
          }
        } finally {
          busy = false;
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, pair, pairedName, existingHostIds, onPaired]);

  const origin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'https://musedesk.cc';

  const activeCommand = pair
    ? resolveInstallCommand(platform, pair.command, pair.windowsCommand, origin, pair.code)
    : '';

  const handlePlatformChange = (next: InstallPlatform) => {
    setPlatform(next);
    resetCopyState();
  };

  const handleCopy = async () => {
    if (!activeCommand) return;
    const ok = await copyTextWithFallback(activeCommand);
    if (!ok) {
      setCopyFallback(true);
      return;
    }
    setCopyFallback(false);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setCopied(true);
    setCopyAnnouncement(pick('已复制安装命令', 'Install command copied'));
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="add-host-modal">
        {pairedName ? (
          <div className="flex flex-col items-center py-3 text-center">
            <span className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-[#34c759] text-white shadow-lg">
              <Check size={32} strokeWidth={3} />
            </span>
            <h2 className="mt-4 text-[22px] font-bold">
              {isSimple ? pick('电脑已连接', 'Computer Connected') : pick('主机已接入', 'Host Connected')}
            </h2>
            <p className="mt-1 text-sm text-[var(--ink-2)]">
              {isSimple
                ? pick(`${pairedName} 已连入工作台，现在可以雇佣你的第一位 AI 员工。`, `${pairedName} is now connected. You can hire your first AI employee.`)
                : pick(`${pairedName} 已连入工作台，现在可以创建你的第一个 Agent。`, `${pairedName} is now connected. You can create your first Agent.`)}
            </p>
            <div className="mt-6 flex w-full gap-2.5">
              <button type="button" onClick={onClose} className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold">
                {pick('稍后', 'Later')}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCreateAgent();
                }}
                className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white dark:bg-[#0068d6]"
              >
                {isSimple ? pick('雇佣 AI 员工', 'Hire AI Employee') : pick('创建 Agent', 'Create Agent')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center text-center">
              <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <Server size={26} />
              </span>
              <h2 className="mt-3 text-[21px] font-bold tracking-tight">
                {pick('在你的电脑上运行', 'Run on Your Computer')}
              </h2>
              <p className="mt-1 text-sm text-[var(--ink-2)]">
                {isSimple
                  ? pick(
                      '支持 macOS、Linux 与 Windows，运行后自动安装本机助手并加密连接。',
                      'Supports macOS, Linux, and Windows. Installs Local Helper and connects securely.',
                    )
                  : pick(
                      '支持 macOS、Linux 与 Windows，运行后自动下载本机节点并加密配对。',
                      'Supports macOS, Linux, and Windows. Downloads the local node and pairs over an encrypted connection.',
                    )}
              </p>
            </div>

            <div className="mt-5">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--ink-2)]">
                  <Loader2 size={16} className="animate-spin" /> {pick('正在生成配对码…', 'Generating pair code…')}
                </div>
              ) : error ? (
                <div className="rounded-2xl bg-red-500/10 p-4 text-center text-sm text-red-500">
                  {error}
                  <button type="button" onClick={loadCode} className="ml-3 underline">
                    {pick('重试', 'Retry')}
                  </button>
                </div>
              ) : (
                pair && (
                  <>
                    <div className="mb-3 flex justify-center">
                      <InstallPlatformTabs variant="app" value={platform} onChange={handlePlatformChange} />
                    </div>

                    <div className="flex items-start gap-3 rounded-2xl bg-[#14161f] p-3.5 font-mono text-[12.5px] leading-relaxed text-zinc-100 shadow-md">
                      <code
                        data-testid="install-command-code"
                        data-platform={platform}
                        className="min-w-0 flex-1 break-all whitespace-pre-wrap"
                      >
                        {platform === 'windows' ? (
                          <span data-testid="install-command-prompt" aria-hidden="true" className="select-none text-sky-400">
                            {'PS> '}
                          </span>
                        ) : (
                          <span data-testid="install-command-prompt" aria-hidden="true" className="select-none text-zinc-400">
                            {'$ '}
                          </span>
                        )}
                        {activeCommand}
                      </code>
                      <button
                        type="button"
                        data-testid="install-command-copy"
                        onClick={handleCopy}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-sans text-xs font-semibold transition ${
                          copied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                        }`}
                      >
                        {copied ? <Check size={13} /> : <Copy size={13} />}
                        {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
                      </button>
                    </div>
                    <span className="sr-only" aria-live="polite">
                      {copyAnnouncement}
                    </span>

                    {platform === 'windows' ? (
                      <p
                        data-testid="install-windows-hint"
                        className="mt-2 flex items-start gap-1.5 text-left text-xs leading-relaxed text-[var(--ink-2)]"
                      >
                        <Terminal size={13} className="mt-0.5 shrink-0" />
                        <span>
                          {pick(
                            '按 Win + X 打开「终端」或「PowerShell」粘贴运行（请勿使用旧版 CMD）。',
                            'Press Win + X, open Terminal or PowerShell, then paste and run (not Command Prompt).',
                          )}
                        </span>
                      </p>
                    ) : (
                      <p className="mt-2 flex items-start gap-1.5 text-left text-xs leading-relaxed text-[var(--ink-2)]">
                        <Terminal size={13} className="mt-0.5 shrink-0" />
                        <span>{pick('打开「终端」粘贴并按回车运行。', 'Open Terminal, paste the command, and press Enter.')}</span>
                      </p>
                    )}

                    {copyFallback && (
                      <p className="mt-1.5 text-left text-xs text-amber-600 dark:text-amber-400">
                        {pick(
                          '当前浏览器限制自动复制，请手动选中上方命令复制。',
                          'Clipboard access is unavailable here. Please select and copy the command above manually.',
                        )}
                      </p>
                    )}

                    <div
                      data-testid="add-host-upgrade-notice"
                      className="mt-3 flex min-w-0 items-start gap-2.5 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)] px-3.5 py-2.5 text-left break-words"
                    >
                      <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[#0f766e] dark:text-[#5eead4]" aria-hidden="true" />
                      <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-2)]">
                        <div className="font-semibold text-[var(--ink)]">
                          {isSimple ? pick('仅用于连接新电脑', 'For connecting a new computer') : pick('仅用于接入新主机', 'For connecting a new host')}
                        </div>
                        <p className="mt-0.5">
                          {isSimple ? (
                            pick(
                              '已经连过的电脑要更新版本，请直接在顶部点电脑名称选择「一键升级」，无需解绑。就算再次运行上方命令，也会自动保留原来的连接和本地聊天记录。',
                              'To update a computer that is already connected, open it from the top bar and choose Update Now — no unlinking needed. Even if you run the command above again, your connection and local chat history stay intact.',
                            )
                          ) : (
                            <>
                              {pick(
                                '已有主机升级请直接在主机详情点击「一键升级」，或在终端运行 ',
                                'To update an existing host, use Update Now in Host Details or run ',
                              )}
                              <code className="inline-block max-w-full rounded bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] break-words dark:bg-white/10">
                                musedesk-node upgrade
                              </code>
                              {pick(
                                '，无需解绑。即使再次运行上方安装命令，也会自动原地升级并保留原有绑定和本地记录。',
                                ' — no unbinding needed. Re-running the install command above also upgrades in place and keeps your binding and local history.',
                              )}
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="mt-6 flex flex-col items-center gap-1.5 text-center">
                      <div className="relative mb-2 h-16 w-16">
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                        <span className="absolute inset-5 rounded-full bg-[var(--accent)] shadow-[0_0_0_6px_var(--accent-soft)]" />
                      </div>
                      <div className="text-[15px] font-semibold">
                        {isSimple ? pick('等待电脑连接', 'Waiting for computer to connect') : pick('等待主机上线', 'Waiting for host to connect')}
                      </div>
                      <div className="font-mono text-xs text-[var(--ink-2)]">
                        {pick('配对码 ', 'Pair code ')}
                        <b>{pair.code}</b>
                        {' · '}
                        {pick(`${countdown} 后失效`, `expires in ${countdown}`)}
                      </div>
                    </div>
                  </>
                )
              )}
            </div>

            <div className="mt-6">
              <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
                {pick('关闭', 'Close')}
              </button>
            </div>
          </>
        )}
      </div>
    </ModalShell>
  );
}
