import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Check, Copy, Github, Laptop, Mail, Server, UserCheck } from 'lucide-react';
import { CONTACT_EMAIL, buildContactMailto, copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';

type CopyKey = 'paths-group' | 'paths-personal' | 'paths-enterprise';

interface UserPathsSectionProps {
  onJumpToDeploy: (tab: 'host' | 'selfhost') => void;
}

export function UserPathsSection({ onJumpToDeploy }: UserPathsSectionProps) {
  const { locale, pick } = useT();
  const [copiedMap, setCopiedMap] = useState<Partial<Record<CopyKey, boolean>>>({});
  const [liveStatus, setLiveStatus] = useState('');
  const timersRef = useRef<Partial<Record<CopyKey, number>>>({});

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      (Object.values(timers) as Array<number | undefined>).forEach((timerId) => {
        if (timerId !== undefined) window.clearTimeout(timerId);
      });
    };
  }, []);

  const handleCopyEmail = async (key: CopyKey) => {
    const ok = await copyTextWithFallback(CONTACT_EMAIL);
    if (!ok) return;

    const existing = timersRef.current[key];
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }

    setCopiedMap((prev) => ({ ...prev, [key]: true }));
    setLiveStatus(
      pick(`已复制邮箱 ${CONTACT_EMAIL}`, `Copied ${CONTACT_EMAIL} to clipboard`),
    );

    timersRef.current[key] = window.setTimeout(() => {
      setCopiedMap((prev) => ({ ...prev, [key]: false }));
      delete timersRef.current[key];
    }, 2000);
  };

  const personalMailto = buildContactMailto('personal', locale);
  const enterpriseMailto = buildContactMailto('enterprise', locale);

  const personalPoints = [
    pick(
      '协助选购并配置主机与模型池，装好 MuseDesk 后直接交付账号',
      'We help provision your host, model pool, and MuseDesk account',
    ),
    pick(
      '电脑、手机、微信和飞书通用同一份对话记忆与常用 Skill',
      'Carry the same memory and skills across desktop, phone, WeChat, and Feishu',
    ),
    pick(
      '不知道怎么选配置，发邮件说明用途即可由我们协助对接',
      'Unsure what to pick? Email your daily workflow and we’ll set it up with you',
    ),
  ];

  const enterprisePoints = [
    pick(
      '协助配好团队主机与模型池，开好成员账号并逐台对接设备',
      'We configure team hosts and model pools, create accounts, and pair each device',
    ),
    pick(
      '团队已有主机或自有账号时，也可直接由我们协助安装上线',
      'Already have servers or accounts? We can install and wire up your existing setup',
    ),
    pick(
      '全员共享全局 Skill、项目文档与多 Agent 协作流，减少重复磨合',
      'Share global skills, project docs, and multi-agent workflows across the team',
    ),
  ];

  const powerUserPoints = [
    pick(
      '免费进入工作台获取配对码，一条命令接入本机，仅走 443 出站连接',
      'Get a pair code in the workbench and link your host with one outbound :443 command',
    ),
    pick(
      '单聊随时切换引擎、群聊多 Agent 协作，历史记录按需检索不丢上下文',
      'Hot-swap engines in one thread, run group chats, and search local history on demand',
    ),
    pick(
      '代码目录、本地文件与模型凭证都留在你的电脑上',
      'Codebases, local files, and model credentials remain on your computer',
    ),
  ];

  const selfHostPoints = [
    pick(
      '克隆开源仓库，Docker Compose 约 3 分钟启动 Go 中继与前端工作台',
      'Clone the open-source repo and launch the Go relay and web UI via Docker Compose in ~3 min',
    ),
    pick(
      '支持 MUSEDESK_ACCESS_TOKEN 独立鉴权，无需注册官方托管账号',
      'Run standalone with MUSEDESK_ACCESS_TOKEN—no hosted account needed',
    ),
    pick(
      '源码与部署配置公开可审，方便接入公司内网或自有云服务器',
      'Inspectable code and deployment files ready for private networks or your own cloud',
    ),
  ];

  return (
    <section id="paths" data-chapter="paths" data-mood="teal" className="py-22 sm:py-28">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
        <span className="sr-only" aria-live="polite">
          {liveStatus}
        </span>

        {/* Section Heading */}
        <div className="max-w-[68ch]">
          <span
            className="inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
            style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
          >
            {pick('选择你的上手方式', 'Choose Your Starting Point')}
          </span>
          <h2 className="mt-4 text-[clamp(30px,4.2vw,50px)] leading-[1.12] font-extrabold tracking-[-0.035em]">
            {pick('按你的情况选入口，', 'Start where you are,')}
            <br />
            {pick('托管代配或自助上手都行。', 'managed setup or self-serve.')}
          </h2>
          <p className="mt-3.5 text-[16px] leading-relaxed text-[var(--ink-2)]">
            {pick(
              '不想自己买服务器和配命令行，直接发邮件由我们代配上线；电脑里已有 AI 工具的个人或技术团队，直接免费连本机或开源自部署。',
              'Skip servers and CLI setup by emailing us for managed onboarding. Already running local AI tools or your own servers? Connect for free or self-host from GitHub.',
            )}
          </p>
        </div>

        {/* Group 1: Managed Setup */}
        <div className="mt-11">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span
                className="inline-flex items-center gap-2 text-[14px] font-bold tracking-tight text-[var(--ink)]"
              >
                <span className="h-2 w-2 rounded-full" style={{ background: 'var(--mood-accent)' }} />
                {pick('零配置托管 · 联系我们代配', 'Managed Setup · We Configure It For You')}
              </span>
              <span className="text-[13.5px] text-[var(--ink-2)]">
                — {pick('由我们协助配好主机、模型池与账号', 'Hosts, model pools, and accounts set up with our team')}
              </span>
            </div>

            <button
              type="button"
              onClick={() => handleCopyEmail('paths-group')}
              className="tactile-pill inline-flex min-h-[38px] items-center gap-2 px-3.5 text-[12.5px] font-semibold text-[var(--ink)] ring-1 ring-black/6 dark:ring-white/10"
              style={{ background: 'var(--mood-surface)' }}
            >
              <Mail size={14} style={{ color: 'var(--mood-accent)' }} />
              <span className="font-mono">{CONTACT_EMAIL}</span>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold"
                style={{ background: 'var(--mood-block)' }}
              >
                {copiedMap['paths-group'] ? <Check size={12} /> : <Copy size={12} />}
                <span>
                  {copiedMap['paths-group'] ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
                </span>
              </span>
            </button>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            {/* Path 1: Personal Managed Setup */}
            <article
              className="tactile-card flex flex-col justify-between rounded-[28px] p-6 shadow-[0_20px_50px_-28px_rgba(12,18,34,0.16)] ring-1 ring-black/6 sm:p-7 dark:ring-white/10"
              style={{ background: 'var(--mood-surface)' }}
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-2xl"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    <UserCheck size={20} />
                  </span>
                  <span
                    className="rounded-full px-3 py-1 text-[12px] font-semibold text-[var(--ink-2)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {pick('个人托管', 'Personal')}
                  </span>
                </div>

                <h3 className="mt-4 text-[20px] font-bold tracking-tight text-[var(--ink)] sm:text-[22px]">
                  {pick('个人零配置托管', 'Personal Managed Setup')}
                </h3>
                <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
                  {pick(
                    '适合不想折腾服务器、终端或模型账号，只想登录后直接用云端 AI 工作台处理日常工作的人。',
                    'For individuals who don’t want to configure servers, terminals, or model keys and just want to sign in and work.',
                  )}
                </p>

                <ul className="mt-5 space-y-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
                  {personalPoints.map((point) => (
                    <li key={point} className="flex items-start gap-2.5">
                      <span
                        className="mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full"
                        style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                      >
                        <Check size={11} strokeWidth={2.8} />
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 border-t border-black/6 pt-4 dark:border-white/10">
                <p className="text-[12.5px] text-[var(--ink-2)]">
                  {pick('人工协助代配交付 · ', 'Provisioned with our team · ')}
                  <span className="font-mono text-[var(--ink)]">{CONTACT_EMAIL}</span>
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <a
                    href={personalMailto}
                    className="tactile-pill inline-flex min-h-[44px] items-center gap-2 bg-[var(--ink)] px-5 text-[14px] font-semibold text-[var(--mood-surface)]"
                  >
                    <Mail size={15} />
                    <span>{pick('邮件联系代配', 'Email for Setup')}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => handleCopyEmail('paths-personal')}
                    className="tactile-pill inline-flex min-h-[44px] items-center gap-1.5 px-4 text-[14px] font-semibold text-[var(--ink)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {copiedMap['paths-personal'] ? <Check size={14} /> : <Copy size={14} />}
                    <span>
                      {copiedMap['paths-personal']
                        ? pick('已复制', 'Copied')
                        : pick('复制邮箱', 'Copy Email')}
                    </span>
                  </button>
                </div>
              </div>
            </article>

            {/* Path 2: 5-50 Person Teams & Business */}
            <article
              className="tactile-card flex flex-col justify-between rounded-[28px] p-6 shadow-[0_20px_50px_-28px_rgba(12,18,34,0.16)] ring-[1.5px] ring-[var(--mood-accent)]/45 sm:p-7"
              style={{ background: 'var(--mood-surface)' }}
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-2xl"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    <Building2 size={20} />
                  </span>
                  <span
                    className="rounded-full px-3 py-1 text-[12px] font-semibold"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    {pick('团队合作', 'For Teams')}
                  </span>
                </div>

                <h3 className="mt-4 text-[20px] font-bold tracking-tight text-[var(--ink)] sm:text-[22px]">
                  {pick('5–50 人团队 / 企业合作', '5–50 Person Teams & Business')}
                </h3>
                <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
                  {pick(
                    '适合 AI 原生、科技、内容、跨境和咨询等小团队与成长型公司，希望全员快速用上工作台并共享 Skill 与文档。',
                    'For 5–50 person AI-native, tech, content, cross-border, and consulting teams rolling out a shared AI workbench.',
                  )}
                </p>

                <ul className="mt-5 space-y-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
                  {enterprisePoints.map((point) => (
                    <li key={point} className="flex items-start gap-2.5">
                      <span
                        className="mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full"
                        style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                      >
                        <Check size={11} strokeWidth={2.8} />
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 border-t border-black/6 pt-4 dark:border-white/10">
                <p className="text-[12.5px] text-[var(--ink-2)]">
                  {pick('人工代配上线与商业授权 · ', 'Team onboarding & commercial licensing · ')}
                  <span className="font-mono text-[var(--ink)]">{CONTACT_EMAIL}</span>
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <a
                    href={enterpriseMailto}
                    className="tactile-pill inline-flex min-h-[44px] items-center gap-2 px-5 text-[14px] font-semibold text-white shadow-[0_14px_28px_-12px_var(--mood-accent)] dark:text-[#042f2e]"
                    style={{ background: 'var(--mood-accent)' }}
                  >
                    <Mail size={15} />
                    <span>{pick('联系企业合作', 'Contact for Teams')}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => handleCopyEmail('paths-enterprise')}
                    className="tactile-pill inline-flex min-h-[44px] items-center gap-1.5 px-4 text-[14px] font-semibold text-[var(--ink)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {copiedMap['paths-enterprise'] ? <Check size={14} /> : <Copy size={14} />}
                    <span>
                      {copiedMap['paths-enterprise']
                        ? pick('已复制', 'Copied')
                        : pick('复制邮箱', 'Copy Email')}
                    </span>
                  </button>
                </div>
              </div>
            </article>
          </div>
        </div>

        {/* Group 2: Self-Serve */}
        <div className="mt-10">
          <div className="mb-4 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="inline-flex items-center gap-2 text-[14px] font-bold tracking-tight text-[var(--ink)]">
              <span className="h-2 w-2 rounded-full" style={{ background: 'var(--mood-accent)' }} />
              {pick('自助上手 · 免费连本机与开源自部署', 'Self-Serve · Free Local & Open Source')}
            </span>
            <span className="text-[13.5px] text-[var(--ink-2)]">
              — {pick('代码与密钥留在你自己的电脑或服务器', 'Source code and credentials stay on your own hardware')}
            </span>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            {/* Path 3: Power Users (Free Local Connect) */}
            <article
              className="tactile-card flex flex-col justify-between rounded-[28px] p-6 shadow-[0_20px_50px_-28px_rgba(12,18,34,0.16)] ring-1 ring-black/6 sm:p-7 dark:ring-white/10"
              style={{ background: 'var(--mood-surface)' }}
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-2xl"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    <Laptop size={20} />
                  </span>
                  <span
                    className="rounded-full px-3 py-1 text-[12px] font-semibold text-[var(--ink-2)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {pick('免费使用', 'Free')}
                  </span>
                </div>

                <h3 className="mt-4 text-[20px] font-bold tracking-tight text-[var(--ink)] sm:text-[22px]">
                  {pick('AI 深度使用者（免费连本机）', 'Power Users (Free Local Connect)')}
                </h3>
                <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
                  {pick(
                    '适合电脑里已经装了 Claude Code、Codex 或 Antigravity，想在云端、桌面和手机统一管理并共享记忆的用户。',
                    'For users already running Claude Code, Codex, or Antigravity locally who want unified control across devices.',
                  )}
                </p>

                <ul className="mt-5 space-y-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
                  {powerUserPoints.map((point) => (
                    <li key={point} className="flex items-start gap-2.5">
                      <span
                        className="mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full"
                        style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                      >
                        <Check size={11} strokeWidth={2.8} />
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 border-t border-black/6 pt-4 dark:border-white/10">
                <p className="text-[12.5px] text-[var(--ink-2)]">
                  {pick(
                    '个人非商用免费 · 支持 macOS / Linux / Windows',
                    'Free for personal noncommercial use · macOS / Linux / Windows',
                  )}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <Link
                    to="/app"
                    className="tactile-pill inline-flex min-h-[44px] items-center bg-[var(--ink)] px-5 text-[14px] font-semibold text-[var(--mood-surface)]"
                  >
                    {pick('免费使用（连本机）', 'Start Free (Local)')}
                  </Link>
                  <button
                    type="button"
                    onClick={() => onJumpToDeploy('host')}
                    className="tactile-pill inline-flex min-h-[44px] items-center px-4 text-[14px] font-semibold text-[var(--ink)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {pick('查看接入命令', 'View Pair Command')}
                  </button>
                </div>
              </div>
            </article>

            {/* Path 4: Engineers & Self-Hosted Teams */}
            <article
              className="tactile-card flex flex-col justify-between rounded-[28px] p-6 shadow-[0_20px_50px_-28px_rgba(12,18,34,0.16)] ring-1 ring-black/6 sm:p-7 dark:ring-white/10"
              style={{ background: 'var(--mood-surface)' }}
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-2xl"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    <Server size={20} />
                  </span>
                  <span
                    className="rounded-full px-3 py-1 text-[12px] font-semibold text-[var(--ink-2)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {pick('开源自部署', 'Open Source')}
                  </span>
                </div>

                <h3 className="mt-4 text-[20px] font-bold tracking-tight text-[var(--ink)] sm:text-[22px]">
                  {pick('技术极客 / 自托管团队', 'Engineers & Self-Hosted Teams')}
                </h3>
                <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
                  {pick(
                    '适合希望完全掌控源码与运行环境，在本地或自有云主机独立部署整套工作台的开发者与技术团队。',
                    'For developers and teams who want full control over source code and infrastructure on their own servers.',
                  )}
                </p>

                <ul className="mt-5 space-y-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
                  {selfHostPoints.map((point) => (
                    <li key={point} className="flex items-start gap-2.5">
                      <span
                        className="mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full"
                        style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                      >
                        <Check size={11} strokeWidth={2.8} />
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 border-t border-black/6 pt-4 dark:border-white/10">
                <p className="text-[12.5px] text-[var(--ink-2)]">
                  {pick(
                    'PolyForm 1.0.0 非商用免费 · 商用请联系授权',
                    'PolyForm 1.0.0 noncommercial · Commercial license available',
                  )}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onJumpToDeploy('selfhost')}
                    className="tactile-pill inline-flex min-h-[44px] items-center bg-[var(--ink)] px-5 text-[14px] font-semibold text-[var(--mood-surface)]"
                  >
                    {pick('Clone 自部署', 'Clone & Self-Host')}
                  </button>
                  <a
                    href="https://github.com/Clycheng/MuseDesk"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tactile-pill inline-flex min-h-[44px] items-center gap-1.5 px-4 text-[14px] font-semibold text-[var(--ink)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    <Github size={15} />
                    <span>{pick('GitHub 仓库', 'GitHub Repo')}</span>
                  </a>
                </div>
              </div>
            </article>
          </div>
        </div>
      </div>
    </section>
  );
}
