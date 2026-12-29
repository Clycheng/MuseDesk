import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Layers, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { HUB_SQUAD_RECIPES, type HubSquadRecipe } from '@/features/hub/hubCatalog';
import { useT } from '@/lib/i18n';

type RecipeFilter = 'all' | HubSquadRecipe['category'];

const CATEGORY_META: Record<RecipeFilter, { zh: string; en: string }> = {
  all: { zh: '全部配方', en: 'All Recipes' },
  content: { zh: '内容创作', en: 'Content' },
  research: { zh: '调研决策', en: 'Research' },
  office: { zh: '日常办公', en: 'Office & Ops' },
  engineering: { zh: '研发交付', en: 'Engineering' },
};

const FILTER_ORDER: RecipeFilter[] = ['all', 'office', 'content', 'research', 'engineering'];

export function HubShowcaseSection() {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const [filter, setFilter] = useState<RecipeFilter>('all');

  const visibleRecipes =
    filter === 'all' ? HUB_SQUAD_RECIPES : HUB_SQUAD_RECIPES.filter((r) => r.category === filter);

  return (
    <section
      id="hub-recipes"
      data-chapter="hub"
      data-mood="teal"
      data-testid="landing-hub-showcase"
      className="py-20 sm:py-24"
    >
      <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-[66ch]">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
              style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
            >
              <Sparkles size={13} />
              <span>
                {pick(
                  `0 Token 团队配方预览 · 共 ${HUB_SQUAD_RECIPES.length} 套实盘编排`,
                  `0-Token Hub Squad Preview · ${HUB_SQUAD_RECIPES.length} Ready-to-Hire Recipes`,
                )}
              </span>
            </span>

            <h2 className="mt-4 text-[clamp(28px,4vw,46px)] leading-[1.12] font-extrabold tracking-[-0.035em] text-[var(--ink)]">
              {pick('不用从零写提示词，', 'Skip writing prompts from scratch,')}
              <br />
              {pick('进工作台一键雇佣整支 AI 小队。', 'hire a complete AI squad in one click.')}
            </h2>

            <p className="mt-3.5 text-[15.5px] leading-relaxed text-[var(--ink-2)]">
              {pick(
                '所有内置配方与工作台 Hub 共用同一套实盘配置，默认开启人工拍板审批，不消耗任何模型 Token 即可先看清角色分工、流水线与绑定技能。',
                'Every recipe below comes directly from the live Workbench Hub catalog—human approval enabled by default, zero tokens needed to inspect roles, pipelines, and bound skills.',
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {FILTER_ORDER.map((cat) => {
              const active = filter === cat;
              const label = isZh ? CATEGORY_META[cat].zh : CATEGORY_META[cat].en;
              return (
                <button
                  key={cat}
                  type="button"
                  data-testid={`hub-filter-${cat}`}
                  onClick={() => setFilter(cat)}
                  className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
                    active
                      ? 'text-white shadow-sm'
                      : 'border border-[var(--sep)] bg-[var(--mood-surface)]/80 text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                  style={active ? { background: 'var(--mood-accent)' } : undefined}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-9 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {visibleRecipes.map((recipe) => {
            const catLabel = isZh ? CATEGORY_META[recipe.category].zh : CATEGORY_META[recipe.category].en;
            return (
              <article
                key={recipe.recipeId}
                data-testid={`hub-showcase-card-${recipe.recipeId}`}
                className="flex flex-col justify-between rounded-2xl border border-[var(--sep)] bg-[var(--mood-surface)]/92 p-5 shadow-[0_10px_30px_-20px_rgba(0,0,0,0.22)] backdrop-blur-xl transition hover:border-[var(--mood-accent)]/60"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold"
                      style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                    >
                      <Layers size={12} />
                      <span>{catLabel}</span>
                    </span>
                    <span className="rounded-full bg-[var(--mood-block)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink-2)]">
                      {isZh ? recipe.badgeZh : recipe.badgeEn}
                    </span>
                  </div>

                  <h3 className="mt-3 text-[18px] leading-snug font-bold tracking-[-0.02em] text-[var(--ink)]">
                    {isZh ? recipe.nameZh : recipe.nameEn}
                  </h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                    {isZh ? recipe.descZh : recipe.descEn}
                  </p>

                  <ol className="mt-4 space-y-2 border-t border-[var(--sep)] pt-3.5">
                    {recipe.steps.map((step, idx) => (
                      <li key={`${recipe.recipeId}-s${idx}`} className="flex items-start gap-2 text-[12.5px]">
                        <span
                          className="mt-0.5 inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
                          style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                        >
                          {idx + 1}
                        </span>
                        <span className="flex-1 leading-snug text-[var(--ink)]">
                          {isZh ? step.titleZh : step.titleEn}
                        </span>
                        {step.isReviewStep ? (
                          <span className="shrink-0 rounded bg-amber-500/14 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                            {pick('审稿打回', 'Gate')}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ol>

                  <div className="mt-3.5 flex flex-wrap gap-1.5">
                    {recipe.skillIds.map((slug) => (
                      <span
                        key={slug}
                        className="rounded-md border border-[var(--sep)] bg-[var(--mood-block)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-2)]"
                      >
                        {slug}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--sep)] pt-3.5">
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-2)]">
                    <Users size={13} />
                    <span>{pick(`${recipe.members.length} 位角色`, `${recipe.members.length} roles`)}</span>
                    <span aria-hidden="true">·</span>
                    <ShieldCheck size={13} style={{ color: 'var(--mood-accent)' }} />
                    <span>{pick('默认拍板', 'Ask mode')}</span>
                  </span>
                  <Link
                    to="/app"
                    data-track={`cta_hub_hire_${recipe.recipeId}`}
                    className="inline-flex items-center gap-1 text-[13px] font-semibold transition hover:opacity-80"
                    style={{ color: 'var(--mood-accent)' }}
                  >
                    <span>{pick('一键雇佣', 'Hire in App')}</span>
                    <ArrowRight size={13} />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--mood-surface)]/85 px-5 py-4 backdrop-blur-xl">
          <p className="text-[13.5px] text-[var(--ink-2)]">
            {pick(
              '想看 MuseDesk 与闭源云端 SaaS、纯命令行 CLI、自搭脚本的客观架构差异？',
              'Want an objective side-by-side look at MuseDesk vs. closed cloud SaaS, pure CLI, and custom scripts?',
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/vs"
              data-track="cta_hub_to_vs"
              className="tactile-pill inline-flex h-10 items-center gap-1.5 border border-[var(--sep)] bg-[var(--mood-block)] px-4 text-[13.5px] font-semibold text-[var(--ink)] transition hover:border-[var(--mood-accent)]"
            >
              <span>{pick('查看架构对比', 'Compare Architectures')}</span>
              <ArrowRight size={14} />
            </Link>
            <Link
              to="/app"
              data-track="cta_hub_open_app"
              className="tactile-pill inline-flex h-10 items-center gap-1.5 px-4 text-[13.5px] font-semibold text-white"
              style={{ background: 'var(--mood-accent)' }}
            >
              <span>{pick('进入工作台打开 Hub', 'Open Hub in Workbench')}</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
