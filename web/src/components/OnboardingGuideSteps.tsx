import { Link } from 'react-router-dom';
import { Loader2, RefreshCw, ShieldCheck } from 'lucide-react';

export type PickFn = (zh: string, en: string) => string;

export function OnboardingGuideHeader({ displayName, pick }: { displayName: string; pick: PickFn }) {
  return (
    <div className="flex flex-col items-center gap-2 pb-1 text-center">
      <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
        {pick('快速接入本机', 'Quick Host Setup')}
      </span>
      <h1 className="text-[clamp(24px,3.2vw,32px)] font-bold tracking-tight">
        {pick(`欢迎，${displayName}`, `Welcome, ${displayName}`)}
      </h1>
      <p className="max-w-[48ch] text-[15px] text-[var(--ink-2)]">
        {pick(
          '你的工作台已就绪。按下面 3 步把电脑接进来，就能在任意浏览器统一管理 Claude Code、Codex 与 Antigravity。',
          'Your workbench is ready. Connect your computer in 3 steps to run Claude Code, Codex, and Antigravity from any browser.',
        )}
      </p>
    </div>
  );
}

export function OnboardingStepOneHeader({ pick }: { pick: PickFn }) {
  return (
    <div className="flex items-start gap-3.5">
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-bold text-white shadow-[0_6px_14px_-6px_var(--accent)]">
        1
      </span>
      <div>
        <h2 className="text-[16.5px] font-bold tracking-tight">
          {pick('在你的电脑上运行一行配对命令', 'Run one pairing command on your computer')}
        </h2>
        <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
          {pick(
            '支持 macOS、Linux 与 Windows，自动下载本机节点程序并建立加密通道。',
            'Supports macOS, Linux, and Windows. Downloads the local node binary and opens an encrypted channel.',
          )}
        </p>
      </div>
    </div>
  );
}

export function OnboardingPairFooter({
  code,
  countdown,
  pick,
  onRefresh,
}: {
  code: string;
  countdown: string;
  pick: PickFn;
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-2)]">
      <span className="inline-flex items-center gap-2 font-medium text-[var(--accent)]">
        <Loader2 size={13} className="animate-spin" />
        {pick('正在等待主机上线（每 2 秒自动检测）', 'Waiting for host to come online (checking every 2s)')}
      </span>
      <span className="inline-flex items-center gap-2">
        <span className="font-mono">
          {pick('配对码 ', 'Pair code ')}<b>{code}</b>{' · '}{pick(`${countdown} 后失效`, `expires in ${countdown}`)}
        </span>
        <button type="button" onClick={onRefresh} className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline">
          <RefreshCw size={11} /> {pick('换一个', 'Refresh')}
        </button>
      </span>
    </div>
  );
}

export function OnboardingUpgradeNotice({ isSimple, pick }: { isSimple: boolean; pick: PickFn }) {
  return (
    <>
      <p className="text-xs text-[var(--ink-2)]">
        {pick(
          '只需 443 端口出站，不用配端口映射或 VPN；代码和各家 AI 的登录凭证都留在本机。',
          'Uses outbound port 443 only—no port forwarding or VPN needed. Code and AI logins stay on your machine.',
        )}
      </p>
      <div
        data-testid="onboarding-upgrade-notice"
        className="flex min-w-0 items-start gap-1.5 rounded-xl bg-[var(--fill-2)] px-3 py-2 text-xs leading-relaxed text-[var(--ink-2)] break-words"
      >
        <ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#0f766e] dark:text-[#5eead4]" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          {isSimple ? (
            pick(
              '此命令用于首次连接新电脑；后续更新只需在电脑详情点「一键升级」，无需解绑，不会清除本地聊天记录。',
              'This command is for first-time computer setup. Later, update from Computer Details — no unlinking needed and local chat history stays intact.',
            )
          ) : (
            <>
              {pick('本命令用于首次接入新主机；后续升级请使用主机详情「一键升级」或终端 ', 'This command is for first-time host setup. Later, update via Host Details or ')}
              <code className="inline-block max-w-full rounded bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] break-words dark:bg-white/10">
                musedesk-node upgrade
              </code>
              {pick('，无需解绑，不会清除本地记录。', ' — no unbinding needed and local history stays intact.')}
            </>
          )}
        </span>
      </div>
    </>
  );
}

export function OnboardingFollowupSteps({ pick }: { pick: PickFn }) {
  return (
    <>
      <div className="rounded-[24px] border border-[var(--sep)] bg-[var(--surface)] p-5 opacity-85">
        <div className="flex items-start gap-3.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-sm font-bold text-[var(--ink-2)]">2</span>
          <div>
            <h2 className="text-[16px] font-bold">{pick('自动识别本机 AI 终端与真实额度', 'Auto-detect local AI CLIs and live quotas')}</h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
              {pick('主机上线后自动检测已登录状态，顶部状态栏实时展示余量，无需填写 API Key。', 'Detects signed-in CLIs automatically once connected and displays live usage without storing API keys.')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {['Claude Code', 'OpenAI Codex', 'Antigravity'].map((name) => (
                <span key={name} className="inline-flex items-center gap-2 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-semibold">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--ink-3)]" />
                  {name}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-[24px] border border-[var(--sep)] bg-[var(--surface)] p-5 opacity-85">
        <div className="flex items-start gap-3.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-sm font-bold text-[var(--ink-2)]">3</span>
          <div>
            <h2 className="text-[16px] font-bold">{pick('创建第一个 Agent，或建群协作处理任务', 'Create your first Agent or start a group chat')}</h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
              {pick('支持随时切换引擎并保留共享上下文；在左下角「全局技能」安装一次，所有终端同步生效。', 'Switch engines anytime while keeping shared context; install global skills once to sync across terminals.')}
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 py-2 text-xs text-[var(--ink-2)]">
        <span>{pick('想先看看接好之后的效果？', 'Want a preview first?')}</span>
        <Link to="/demo" className="font-semibold text-[var(--accent)] hover:underline">{pick('打开交互演示 →', 'Open Live Demo →')}</Link>
        <span>·</span>
        <Link to="/" className="font-semibold text-[var(--accent)] hover:underline">{pick('返回官网介绍', 'Back to Homepage')}</Link>
      </div>
    </>
  );
}
