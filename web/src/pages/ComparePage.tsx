import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Github,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { HUB_SQUAD_RECIPES } from '@/features/hub/hubCatalog';
import { useT } from '@/lib/i18n';
import '@/styles/landing-choreo.css';

interface LocalizedText {
  zh: string;
  en: string;
}

interface CompareDimension {
  id: 'privacy' | 'memory' | 'mobile' | 'collab';
  icon: typeof ShieldCheck;
  title: LocalizedText;
  summary: LocalizedText;
  musedesk: LocalizedText;
  cloudSaas: LocalizedText;
  pureCli: LocalizedText;
  customScripts: LocalizedText;
}

const COMPARE_DIMENSIONS: CompareDimension[] = [
  {
    id: 'privacy',
    icon: ShieldCheck,
    title: { zh: '隐私与可审计', en: 'Privacy & Auditability' },
    summary: { zh: '源码、凭证与业务文件的真实控制权', en: 'Who controls source code, keys, and project files' },
    musedesk: {
      zh: '核心仓库开源可审计；API Key 本地 0600 权限存盘，项目文件不出本机；高风险动作默认弹出审批卡由你拍板。',
      en: 'Open-source auditable runtime; API keys saved locally with 0600 permissions, files stay on your device, and risky actions pause for explicit ask-mode approval.',
    },
    cloudSaas: {
      zh: '闭源黑盒运行在第三方云端，源码不可审，上下文、文档或凭证通常需托管上传至平台服务器。',
      en: 'Closed-source cloud black box; source cannot be audited and prompts, files, or keys typically pass through vendor servers.',
    },
    pureCli: {
      zh: '文件留在本机，但各工具配置分散，缺少统一的可视化审批卡片与防泄密脱敏分享护栏。',
      en: 'Files remain local, yet permissions are scattered across terminals without unified visual approval gates or redaction guards.',
    },
    customScripts: {
      zh: '脚本运行在本地，但密钥常散落环境变量或配置文件，缺少统一权限隔离与可追溯审批记录。',
      en: 'Runs locally, but secrets often scatter across env files with no unified approval gate or audit trail.',
    },
  },
  {
    id: 'memory',
    icon: Cpu,
    title: { zh: '多引擎防失忆', en: 'Multi-Engine & Anti-Amnesia' },
    summary: { zh: '跨模型切换、长程检索与多项目隔离', en: 'Mid-task model swaps, retrieval, and project isolation' },
    musedesk: {
      zh: 'Claude Code、Codex、Antigravity 与国产兼容 Key 同会话热切不断档；SQLite 双通道 FTS5 检索 + N 个独立空间硬隔离。',
      en: 'Hot-swap Claude Code, Codex, Antigravity, or compatible API keys mid-thread without losing context; SQLite dual-channel FTS5 search + hard isolation across N workspaces.',
    },
    cloudSaas: {
      zh: '往往锁定单一厂商模型生态，长对话上下文压缩后容易遗忘早期硬约束，多项目共用聊天列表易串台。',
      en: 'Typically locked to one vendor model; long chats drop early rules after compaction and projects easily bleed together.',
    },
    pureCli: {
      zh: '单窗口绑定单一 CLI 进程，切换模型需手工复制粘贴历史，跨工具文档与会话难以统一检索。',
      en: 'Each terminal binds to one CLI process; switching models requires manual copy-paste and cross-tool history stays fragmented.',
    },
    customScripts: {
      zh: '多为无状态单次脚本，缺少结构化双通道记忆索引与空间边界，每次重跑依赖人工维护上下文。',
      en: 'Mostly stateless one-off runs with no structured memory index or workspace boundary; context has to be stitched manually.',
    },
  },
  {
    id: 'mobile',
    icon: Smartphone,
    title: { zh: '极简上手与移动端', en: 'Effortless UX & Mobile' },
    summary: { zh: '非技术成员门槛与外出随时拍板体验', en: 'Everyday readability and on-the-go sign-off' },
    musedesk: {
      zh: '微信式群聊协作 + 3 行结论优先折叠 + 微信 ClawBot 联动 + 1.4M 纯原生 Kotlin Android App，手机随时看摘要与拍板。',
      en: 'Group-chat UX with 3-line summary-first folding, WeChat ClawBot bridge, and a 1.4M native Kotlin Android app for quick reviews anywhere.',
    },
    cloudSaas: {
      zh: '网页后台表单与工作流编排层级重，且难以安全直连本机私有目录与本地研发工具链。',
      en: 'Heavy browser dashboards and complex workflow builders that cannot natively operate inside local project directories.',
    },
    pureCli: {
      zh: '强依赖桌面终端与命令参数，输出满屏原始日志，外出拿手机基本无法跟进进度或审批。',
      en: 'Tied to desktop terminals and raw log streams; nearly unusable from a phone when you step away from your desk.',
    },
    customScripts: {
      zh: '没有统一群聊界面和移动客户端，非研发同事上手成本高，异常排查全靠手动翻终端输出。',
      en: 'No chat interface or mobile client; high barrier for non-engineers and debugging means digging through raw logs.',
    },
  },
  {
    id: 'collab',
    icon: Users,
    title: { zh: '轻量协作与资产复用', en: 'Lightweight Collab & Reuse' },
    summary: { zh: '拉人协同的安全边界与团队配方沉淀', en: 'Safe workspace sharing and reusable team recipes' },
    musedesk: {
      zh: `工作区级邀请链接轻量协作（Owner 锁死写与改配权限）+ 内置 Hub 一键雇佣 ${HUB_SQUAD_RECIPES.length} 套配方与自动脱敏口令分享。`,
      en: `Workspace-scoped invite links (Owner keeps write/config lock) plus built-in Hub with ${HUB_SQUAD_RECIPES.length} one-click squad recipes and auto-redacted share codes.`,
    },
    cloudSaas: {
      zh: '协作通常绑在按席位付费的企业账号墙后，角色设定与提示词流程难以导出复用或迁移到本地。',
      en: 'Collaboration usually sits behind per-seat enterprise paywalls, locking prompts and workflows inside one vendor.',
    },
    pureCli: {
      zh: '天然单机单人孤岛，难以把多角色分工、审稿打回流与技能清单打包沉淀给团队成员。',
      en: 'Inherently single-player; hard to package multi-role review loops and skill sets for teammates to reuse.',
    },
    customScripts: {
      zh: '靠手动发脚本和文档口头交接，缺少团队配置 Schema 校验与一键密钥脱敏，容易误泄隐私。',
      en: 'Handed off by copying scripts and docs manually with no schema validation or built-in secret redaction.',
    },
  },
];

export function ComparePage() {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';

  useEffect(() => {
    document.title = pick(
      '为什么选 MuseDesk · 客观架构对比',
      'Why MuseDesk · Objective Architecture Comparison',
    );
  }, [pick]);

  const tx = (item: LocalizedText) => (isZh ? item.zh : item.en);

  return (
    <div className="landing-shell md-landing min-h-screen" data-mood="blue" data-testid="compare-page">
      <header className="sticky top-0 z-40 border-b border-[var(--sep)] bg-[var(--mood-surface)]/86 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Link
              to="/"
              data-testid="compare-nav-home"
              className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--sep)] bg-[var(--mood-surface)] px-3.5 text-[13.5px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]"
            >
              <ArrowLeft size={14} />
              <img src="/logo.svg" alt="" width={20} height={20} className="rounded-md" />
              <span>{pick('返回首页', 'Home')}</span>
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <LanguageSwitcher />
            <Link
              to="/use-cases"
              data-testid="compare-nav-use-cases"
              className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--mood-surface)] px-3.5 text-[13.5px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]"
            >
              {pick('实战场景', 'Use Cases')}
            </Link>
            <Link
              to="/demo"
              data-testid="compare-nav-demo"
              className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--mood-surface)] px-3.5 text-[13.5px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]"
            >
              {pick('在线体验', 'Live Demo')}
            </Link>
            <Link
              to="/app"
              data-testid="compare-nav-app"
              className="inline-flex h-10 items-center rounded-full px-4 text-[13.5px] font-semibold text-white shadow-sm transition hover:opacity-90"
              style={{ background: 'var(--mood-accent)' }}
            >
              {pick('进入工作台', 'Open App')}
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1180px] px-4 pt-10 pb-16 sm:px-6 sm:pt-14 sm:pb-20">
        <section className="max-w-[72ch]">
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
            style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
          >
            <Sparkles size={13} />
            <span>{pick('开源本地优先 · 客观架构对照', 'Open-Source Local-First · Architecture Comparison')}</span>
          </span>

          <h1 className="mt-4 text-[clamp(30px,4.8vw,52px)] leading-[1.1] font-extrabold tracking-[-0.035em] text-[var(--ink)]">
            {pick('为什么选 MuseDesk？', 'Why choose MuseDesk?')}
          </h1>

          <p className="mt-4 text-[16px] leading-relaxed text-[var(--ink-2)]">
            {pick(
              '不拿虚构跑分或第三方报价凑噱头。下面从 4 个决定日常效率与数据安全的底层架构维度，客观对照 MuseDesk（开源本地优先）与闭源单模型云端 SaaS、纯命令行 CLI、无记忆自搭脚本的实际差异。',
              'No fabricated benchmarks or third-party pricing claims. Here is an objective look across 4 architectural dimensions comparing MuseDesk (open-source local-first) against closed single-model cloud SaaS, pure terminal CLIs, and stateless custom scripts.',
            )}
          </p>
        </section>

        <section aria-label={pick('四维架构对比矩阵', '4-Dimension Architecture Matrix')} data-testid="compare-matrix" className="mt-10">
          <div className="mb-3 hidden grid-cols-[1.15fr_1fr_1fr_1fr] gap-3 px-2 text-[12.5px] font-bold tracking-wide uppercase lg:grid">
            <div className="flex items-center gap-1.5" style={{ color: 'var(--mood-accent)' }}>
              <CheckCircle2 size={14} />
              <span>{pick('MuseDesk · 开源本地优先', 'MuseDesk · Open-Source Local-First')}</span>
            </div>
            <div className="text-[var(--ink-2)]">{pick('闭源单模型云端 SaaS', 'Closed Single-Model Cloud SaaS')}</div>
            <div className="text-[var(--ink-2)]">{pick('纯命令行 CLI', 'Pure Terminal CLI')}</div>
            <div className="text-[var(--ink-2)]">{pick('无记忆自搭脚本', 'Stateless Custom Scripts')}</div>
          </div>

          <div className="space-y-4">
            {COMPARE_DIMENSIONS.map((dim) => {
              const Icon = dim.icon;
              return (
                <article
                  key={dim.id}
                  data-testid={`compare-dim-${dim.id}`}
                  className="rounded-2xl border border-[var(--sep)] bg-[var(--mood-surface)]/92 p-4 shadow-[0_10px_30px_-22px_rgba(0,0,0,0.22)] sm:p-5"
                >
                  <div className="flex flex-wrap items-center gap-2.5 border-b border-[var(--sep)] pb-3.5">
                    <span
                      className="inline-flex h-8 w-8 items-center justify-center rounded-xl"
                      style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                    >
                      <Icon size={16} />
                    </span>
                    <div>
                      <h2 className="text-[17px] leading-tight font-bold text-[var(--ink)]">{tx(dim.title)}</h2>
                      <p className="text-[12.5px] text-[var(--ink-2)]">{tx(dim.summary)}</p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-[1.15fr_1fr_1fr_1fr]">
                    <div
                      className="rounded-xl border p-3.5"
                      style={{
                        borderColor: 'color-mix(in srgb, var(--mood-accent) 42%, transparent)',
                        background: 'var(--mood-accent-soft)',
                      }}
                    >
                      <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-bold lg:hidden" style={{ color: 'var(--mood-accent)' }}>
                        <CheckCircle2 size={13} />
                        <span>{pick('MuseDesk · 开源本地优先', 'MuseDesk · Open-Source Local-First')}</span>
                      </div>
                      <p className="text-[13.5px] leading-relaxed font-medium text-[var(--ink)]">{tx(dim.musedesk)}</p>
                    </div>

                    {[
                      { label: pick('闭源单模型云端 SaaS', 'Closed Single-Model Cloud SaaS'), body: dim.cloudSaas },
                      { label: pick('纯命令行 CLI', 'Pure Terminal CLI'), body: dim.pureCli },
                      { label: pick('无记忆自搭脚本', 'Stateless Custom Scripts'), body: dim.customScripts },
                    ].map((alt) => (
                      <div key={alt.label} className="rounded-xl border border-[var(--sep)] bg-[var(--mood-block)] p-3.5">
                        <div className="mb-1.5 text-[12px] font-semibold text-[var(--ink-2)] lg:hidden">{alt.label}</div>
                        <p className="text-[13.5px] leading-relaxed text-[var(--ink-2)]">{tx(alt.body)}</p>
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section
          data-testid="compare-cta"
          className="mt-10 rounded-3xl border border-[var(--sep)] bg-[var(--mood-surface)]/92 p-6 shadow-[0_14px_36px_-24px_rgba(0,0,0,0.24)] sm:p-8"
        >
          <p className="text-[12.5px] font-medium text-[var(--ink-2)]">
            {pick(
              '客观声明：以上每条 MuseDesk 能力均对应现网已上线实盘功能，无任何虚构第三方价格或跑分对比。',
              'Transparency note: Every MuseDesk point above corresponds strictly to shipped capabilities, with zero fabricated third-party pricing or benchmarks.',
            )}
          </p>
          <h2 className="mt-2 text-[22px] leading-snug font-extrabold tracking-[-0.02em] text-[var(--ink)] sm:text-[26px]">
            {pick('30 秒亲自体验，再决定要不要把 AI 团队迁到本地。', 'Try it in 30 seconds before moving your AI workflows local.')}
          </h2>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              to="/app"
              data-testid="compare-cta-app"
              data-track="cta_compare_app"
              className="tactile-pill inline-flex h-11 items-center gap-1.5 px-5 text-[14.5px] font-semibold text-white shadow-sm"
              style={{ background: 'var(--mood-accent)' }}
            >
              <span>{pick('直接进入工作台', 'Open Workbench')}</span>
              <ArrowRight size={15} />
            </Link>
            <Link
              to="/demo"
              data-testid="compare-cta-demo"
              data-track="cta_compare_demo"
              className="tactile-pill inline-flex h-11 items-center gap-1.5 bg-[var(--ink)] px-5 text-[14.5px] font-semibold text-[var(--mood-surface)]"
            >
              <span>{pick('免登录看演示', 'Try Live Demo')}</span>
              <ArrowRight size={15} />
            </Link>
            <a
              href="https://github.com/Clycheng/MuseDesk"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="compare-cta-github"
              data-track="cta_compare_github"
              className="tactile-pill inline-flex h-11 items-center gap-2 border border-[var(--sep)] bg-[var(--mood-block)] px-5 text-[14.5px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]"
            >
              <Github size={16} />
              <span>{pick('查看 GitHub 源码', 'View GitHub Source')}</span>
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
