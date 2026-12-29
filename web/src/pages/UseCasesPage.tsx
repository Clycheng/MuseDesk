import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Pause, Play,
  RotateCcw, ShieldCheck, SkipForward, Sparkles,
} from 'lucide-react';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { HUB_SQUAD_RECIPES } from '@/features/hub/hubCatalog';
import {
  clampUseCaseStep, DEFAULT_USE_CASE_ID, getUseCaseById, stepUseCase,
  USE_CASE_SCENARIOS, type LocalizedCopy, type UseCaseId,
} from '@/features/useCases/useCasesData';
import { useT } from '@/lib/i18n';
import '@/styles/landing-choreo.css';

const AUTO_ADVANCE_MS = 2400;

export interface UseCasesPageProps {
  initialScenarioId?: UseCaseId;
  initialStep?: number;
}

export function UseCasesPage({ initialScenarioId = DEFAULT_USE_CASE_ID, initialStep = 0 }: UseCasesPageProps = {}) {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const [scenarioId, setScenarioId] = useState<UseCaseId>(initialScenarioId);
  const scenario = getUseCaseById(scenarioId);
  const totalSteps = scenario.steps.length;
  const [activeStep, setActiveStep] = useState<number>(() => clampUseCaseStep(initialStep, totalSteps));
  const [isPlaying, setIsPlaying] = useState(false);

  const safeStep = clampUseCaseStep(activeStep, totalSteps);
  const isAtEnd = safeStep >= totalSteps - 1;
  const visibleSteps = scenario.steps.slice(0, safeStep + 1);
  const tx = (c: LocalizedCopy) => (isZh ? c.zh : c.en);

  useEffect(() => {
    document.title = pick('真实使用场景回放 · MuseDesk', 'Interactive Use Cases · MuseDesk');
  }, [pick]);

  useEffect(() => {
    if (!isPlaying || isAtEnd) return undefined;
    const timer = window.setInterval(() => setActiveStep((p) => stepUseCase(p, totalSteps, 1).step), AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [isPlaying, isAtEnd, totalSteps]);

  useEffect(() => {
    if (isPlaying && isAtEnd) setIsPlaying(false);
  }, [isPlaying, isAtEnd]);

  const handleSelectScenario = (nextId: UseCaseId) => { setIsPlaying(false); setScenarioId(nextId); setActiveStep(0); };
  const handleTogglePlay = () => {
    if (isPlaying) { setIsPlaying(false); return; }
    if (isAtEnd) setActiveStep(0);
    setIsPlaying(true);
  };

  return (
    <div className="landing-shell md-landing min-h-screen" data-mood="violet" data-testid="use-cases-page">
      <header className="sticky top-0 z-40 border-b border-[var(--sep)] bg-[var(--mood-surface)]/86 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:px-6">
          <Link
            to="/"
            data-testid="use-cases-nav-home"
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--sep)] bg-[var(--mood-surface)] px-3.5 text-[13.5px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]"
          >
            <ArrowLeft size={14} />
            <img src="/logo.svg" alt="" width={20} height={20} className="rounded-md" />
            <span>{pick('返回首页', 'Home')}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <LanguageSwitcher />
            <Link to="/vs" data-testid="use-cases-nav-vs" className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--mood-surface)] px-3.5 text-[13.5px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]">
              {pick('架构对比', 'Compare')}
            </Link>
            <Link to="/demo" data-testid="use-cases-nav-demo" className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--mood-surface)] px-3.5 text-[13.5px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]">
              {pick('在线体验', 'Live Demo')}
            </Link>
            <Link to="/app" data-testid="use-cases-nav-app" className="inline-flex h-10 items-center rounded-full px-4 text-[13.5px] font-semibold text-white shadow-sm transition hover:opacity-90" style={{ background: 'var(--mood-accent)' }}>
              {pick('进入工作台', 'Open App')}
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1180px] px-4 pt-10 pb-16 sm:px-6 sm:pt-14 sm:pb-20">
        <section className="max-w-[74ch]">
          <span
            data-testid="use-cases-replay-badge"
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
            style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
          >
            <Sparkles size={13} />
            <span>{pick('0 Token 离线演示回放 · 真实工作流还原', '0-Token Offline Demo Replay · Real Workflow Walkthrough')}</span>
          </span>
          <h1 className="mt-4 text-[clamp(30px,4.8vw,50px)] leading-[1.1] font-extrabold tracking-[-0.035em] text-[var(--ink)]">
            {pick('4 类高频实战场景，先看清怎么跑再用。', '4 daily workflows, stepped through before you install.')}
          </h1>
          <p className="mt-3.5 text-[15.5px] leading-relaxed text-[var(--ink-2)]">
            {pick(
              '诚实说明：以下交互回放为离线预置演示回放（0 后端请求、0 Token 消耗），完整还原 MuseDesk 现网已上线的 Hub 配方、多引擎热切、手机原生 App 与 N 空间隔离能力。',
              'Honest note: these interactive steps are offline demo replays (zero backend calls, zero tokens) faithfully walking through shipped Hub recipes, engine hot-swap, native mobile ops, and N-space isolation.',
            )}
          </p>
        </section>

        <div role="tablist" aria-label={pick('场景切换', 'Use case tabs')} className="mt-8 flex flex-wrap gap-2">
          {USE_CASE_SCENARIOS.map((sc) => {
            const active = sc.id === scenario.id;
            return (
              <button
                key={sc.id} type="button" role="tab" aria-selected={active}
                data-testid={`use-case-tab-${sc.id}`} data-active={active ? 'true' : 'false'}
                onClick={() => handleSelectScenario(sc.id)}
                className={`rounded-full px-4 py-2 text-[13.5px] font-semibold transition ${
                  active ? 'text-white shadow-sm' : 'border border-[var(--sep)] bg-[var(--mood-surface)] text-[var(--ink-2)] hover:border-[var(--mood-accent)] hover:text-[var(--ink)]'
                }`}
                style={active ? { background: 'var(--mood-accent)' } : undefined}
              >
                {tx(sc.tabLabel)}
              </button>
            );
          })}
        </div>

        <section
          data-testid="use-case-detail"
          className="mt-6 rounded-3xl border border-[var(--sep)] bg-[var(--mood-surface)]/92 p-5 shadow-[0_14px_38px_-24px_rgba(0,0,0,0.22)] sm:p-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-full px-3 py-1 text-[12px] font-semibold" style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}>
              {tx(scenario.badge)}
            </span>
            <span className="text-[12px] font-medium text-[var(--ink-2)]">{pick('离线演示回放 · 不消耗模型额度', 'Offline Demo Replay · 0 Tokens')}</span>
          </div>

          <h2 className="mt-3 text-[clamp(22px,3vw,30px)] leading-tight font-extrabold tracking-[-0.025em] text-[var(--ink)]">{tx(scenario.title)}</h2>
          <p className="mt-2 max-w-[74ch] text-[14.5px] leading-relaxed text-[var(--ink-2)]">{tx(scenario.subtitle)}</p>

          <div data-testid="use-case-before-after" className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-[var(--sep)] bg-[var(--mood-block)] p-4">
              <div className="flex items-center gap-2 text-[13px] font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle size={15} />
                <span>{pick('传统做法痛点', 'Traditional Pain Points')}</span>
              </div>
              <ul className="mt-3 space-y-2 text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                {scenario.painBefore.map((item) => (
                  <li key={item.zh} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{tx(item)}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border p-4" style={{ borderColor: 'color-mix(in srgb, var(--mood-accent) 40%, transparent)', background: 'var(--mood-accent-soft)' }}>
              <div className="flex items-center gap-2 text-[13px] font-bold" style={{ color: 'var(--mood-accent)' }}>
                <CheckCircle2 size={15} />
                <span>{pick('MuseDesk 实盘解法', 'How MuseDesk Solves It')}</span>
              </div>
              <ul className="mt-3 space-y-2 text-[13.5px] leading-relaxed text-[var(--ink)]">
                {scenario.musedeskAfter.map((item) => (
                  <li key={item.zh} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--mood-accent)' }} />
                    <span>{tx(item)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div data-testid="use-case-replay-stage" className="mt-7 border-t border-[var(--sep)] pt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button" data-testid="use-case-play-toggle" onClick={handleTogglePlay}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold text-white transition hover:opacity-90"
                  style={{ background: 'var(--mood-accent)' }}
                >
                  {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                  <span>{isPlaying ? pick('暂停回放', 'Pause') : isAtEnd ? pick('重新播放', 'Replay') : pick('自动播放', 'Auto Play')}</span>
                </button>
                <button
                  type="button" data-testid="use-case-next-step" disabled={isAtEnd}
                  onClick={() => { setIsPlaying(false); setActiveStep((p) => stepUseCase(p, totalSteps, 1).step); }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--mood-block)] px-3.5 text-[13px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)] disabled:opacity-45"
                >
                  <SkipForward size={13} />
                  <span>{pick('下一步', 'Next Step')}</span>
                </button>
                <button
                  type="button" data-testid="use-case-reset"
                  onClick={() => { setIsPlaying(false); setActiveStep(0); }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--mood-surface)] px-3.5 text-[13px] font-semibold text-[var(--ink-2)] transition hover:text-[var(--ink)]"
                >
                  <RotateCcw size={13} />
                  <span>{pick('重置', 'Reset')}</span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                {scenario.steps.map((st, idx) => (
                  <button
                    key={st.id} type="button" data-testid={`use-case-dot-${idx}`}
                    aria-label={pick(`跳到第 ${idx + 1} 步`, `Jump to step ${idx + 1}`)}
                    onClick={() => { setIsPlaying(false); setActiveStep(idx); }}
                    className={`h-2.5 rounded-full transition-all ${idx === safeStep ? 'w-7' : 'w-2.5 opacity-45 hover:opacity-80'}`}
                    style={{ background: idx <= safeStep ? 'var(--mood-accent)' : 'var(--ink-2)' }}
                  />
                ))}
                <span className="ml-1 font-mono text-[12px] font-semibold text-[var(--ink-2)]">{safeStep + 1} / {totalSteps}</span>
              </div>
            </div>

            <ol className="mt-4 space-y-3">
              {visibleSteps.map((step) => (
                <li
                  key={step.id} data-testid={`use-case-step-${step.id}`}
                  className={`rounded-2xl border p-4 ${step.isReviewGate ? 'border-amber-500/45 bg-amber-500/[0.08]' : 'border-[var(--sep)] bg-[var(--mood-block)]/70'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-bold text-[var(--ink)]">{tx(step.actor)}</span>
                      <span className="rounded-md bg-[var(--mood-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-2)]">{tx(step.role)}</span>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--mood-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--ink-2)]">
                      {step.isReviewGate ? <ShieldCheck size={12} className="text-amber-600 dark:text-amber-300" /> : null}
                      <span>{tx(step.tag)}</span>
                    </span>
                  </div>
                  <h3 className="mt-2 text-[15px] font-bold text-[var(--ink)]">{tx(step.title)}</h3>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ink-2)]">{tx(step.content)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section data-testid="use-cases-cta" className="mt-8 rounded-3xl border border-[var(--sep)] bg-[var(--mood-surface)]/92 p-6 sm:p-7">
          <h2 className="text-[20px] font-extrabold text-[var(--ink)] sm:text-[24px]">
            {pick(
              `看清流程后，30 秒在线体验或直连本机雇佣全部 ${HUB_SQUAD_RECIPES.length} 套配方。`,
              `Try the 30-second live demo or hire all ${HUB_SQUAD_RECIPES.length} Hub recipes locally.`,
            )}
          </h2>
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <Link to="/demo" data-testid="use-cases-cta-demo" className="tactile-pill inline-flex h-11 items-center gap-1.5 px-5 text-[14px] font-semibold text-white" style={{ background: 'var(--mood-accent)' }}>
              <span>{pick('免登录看演示', 'Try Live Demo')}</span><ArrowRight size={14} />
            </Link>
            <Link to="/vs" data-testid="use-cases-cta-vs" className="tactile-pill inline-flex h-11 items-center gap-1.5 border border-[var(--sep)] bg-[var(--mood-block)] px-4 text-[14px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]">
              <span>{pick('查看架构对比', 'Compare Architectures')}</span><ArrowRight size={14} />
            </Link>
            <Link to="/#hub-recipes" data-testid="use-cases-cta-hub" className="tactile-pill inline-flex h-11 items-center gap-1.5 border border-[var(--sep)] bg-[var(--mood-surface)] px-4 text-[14px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]">
              <span>{pick(`浏览 ${HUB_SQUAD_RECIPES.length} 套 Hub 配方`, `Browse ${HUB_SQUAD_RECIPES.length} Hub Recipes`)}</span>
            </Link>
            <Link to="/#deploy" data-testid="use-cases-cta-deploy" className="tactile-pill inline-flex h-11 items-center gap-1.5 border border-[var(--sep)] bg-[var(--mood-surface)] px-4 text-[14px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]">
              <span>{pick('本机与自部署指南', 'Local & Self-Host Guide')}</span>
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
