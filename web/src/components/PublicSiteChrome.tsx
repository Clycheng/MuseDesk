import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Globe, Mail } from 'lucide-react';
import type { SeoLocale } from '@/content/seoRegistry';
import { GITHUB_REPO_URL } from '@/features/landing/landingStageData';
import { CONTACT_EMAIL, copyTextWithFallback } from '@/lib/contact';
import { useI18nStore } from '@/lib/i18n';

export type PublicRouteKey = 'home' | 'use-cases' | 'vs' | 'guides' | 'faq';

const DEFAULT_PATH_MAP: Record<PublicRouteKey, Record<SeoLocale, string>> = {
  home: { en: '/', 'zh-CN': '/zh' },
  'use-cases': { en: '/use-cases', 'zh-CN': '/zh/use-cases' },
  vs: { en: '/vs', 'zh-CN': '/zh/vs' },
  guides: { en: '/guides', 'zh-CN': '/zh/guides' },
  faq: { en: '/faq', 'zh-CN': '/zh/faq' },
};

const EXACT_ALTERNATE_MAP: Record<string, string> = {
  '/': '/zh',
  '/zh': '/',
  '/use-cases': '/zh/use-cases',
  '/zh/use-cases': '/use-cases',
  '/vs': '/zh/vs',
  '/zh/vs': '/vs',
  '/guides': '/zh/guides',
  '/zh/guides': '/guides',
  '/faq': '/zh/faq',
  '/zh/faq': '/faq',
};

export function resolvePublicAlternatePath(
  currentPath: string,
  locale: SeoLocale,
  explicitAlternatePath?: string | null,
): string {
  if (explicitAlternatePath && explicitAlternatePath.startsWith('/')) {
    return explicitAlternatePath;
  }
  const clean = currentPath.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  if (EXACT_ALTERNATE_MAP[clean]) return EXACT_ALTERNATE_MAP[clean];
  if (clean.startsWith('/zh/vs/')) return '/vs';
  if (clean.startsWith('/vs/')) return '/zh/vs';
  if (clean.startsWith('/zh/guides/')) return '/guides';
  if (clean.startsWith('/guides/')) return '/zh/guides';
  return locale === 'zh-CN' ? '/' : '/zh';
}

export interface PublicSiteTopbarProps {
  locale: SeoLocale;
  currentRoute: PublicRouteKey;
  currentPath?: string;
  alternatePath?: string | null;
}

export function PublicSiteTopbar({ locale, currentRoute, currentPath, alternatePath }: PublicSiteTopbarProps) {
  const isZh = locale === 'zh-CN';
  const nextLocale: SeoLocale = isZh ? 'en' : 'zh-CN';
  const resolvedPath = currentPath ?? DEFAULT_PATH_MAP[currentRoute][locale];
  const altPath = resolvePublicAlternatePath(resolvedPath, locale, alternatePath);
  const p = (en: string, zh: string) => (isZh ? zh : en);

  const navItems: Array<{ key: PublicRouteKey | 'demo'; to: string; label: string }> = [
    { key: 'demo', to: '/demo', label: p('Demo', '演示') },
    { key: 'use-cases', to: isZh ? '/zh/use-cases' : '/use-cases', label: p('Use Cases', '场景') },
    { key: 'vs', to: isZh ? '/zh/vs' : '/vs', label: p('Compare', '对比') },
    { key: 'guides', to: isZh ? '/zh/guides' : '/guides', label: p('Guides', '指南') },
    { key: 'faq', to: isZh ? '/zh/faq' : '/faq', label: p('FAQ', '常见问题') },
  ];

  return (
    <header className="sticky top-0 z-50 border-b border-[var(--sep)] bg-[var(--surface)]/92 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between gap-3 px-4 sm:px-6">
        <Link to={isZh ? '/zh' : '/'} className="inline-flex shrink-0 items-center gap-2">
          <img src="/logo.svg" alt="" width={24} height={24} className="shrink-0" />
          <span className="text-[15.5px] font-bold tracking-[-0.025em] text-[var(--ink)]">MuseDesk</span>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-5 whitespace-nowrap text-[13.5px] font-medium text-[var(--ink-2)] md:flex">
          {navItems.map((item) => (
            <Link
              key={item.key}
              to={item.to}
              className={`transition hover:text-[var(--ink)] ${currentRoute === item.key ? 'font-semibold text-[var(--ink)]' : ''}`}
            >
              {item.label}
            </Link>
          ))}
          <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className="transition hover:text-[var(--ink)]">
            GitHub
          </a>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            to={altPath}
            data-testid="public-locale-switch"
            onClick={() => useI18nStore.getState().setLocale(nextLocale)}
            className="inline-flex h-8.5 items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--ink-3)]"
          >
            <Globe size={13} />
            <span>{isZh ? 'EN' : '中文'}</span>
          </Link>
          <Link
            to="/app"
            data-track="cta_nav_app"
            className="inline-flex h-8.5 items-center rounded-full bg-[#0055E5] px-3.5 text-xs font-semibold text-white transition hover:brightness-110"
          >
            {p('Open App', '打开工作台')}
          </Link>
        </div>
      </div>

      <nav
        aria-label={p('Mobile navigation', '移动端导航')}
        data-testid="public-mobile-subnav"
        className="flex items-center gap-1.5 overflow-x-auto border-t border-[var(--sep)]/70 px-4 py-1.5 text-xs font-medium text-[var(--ink-2)] md:hidden"
      >
        {navItems.map((item) => (
          <Link
            key={item.key}
            to={item.to}
            className={`shrink-0 rounded-full px-2.5 py-1 whitespace-nowrap transition ${
              currentRoute === item.key ? 'bg-[#0055E5]/10 font-semibold text-[#0055E5]' : 'hover:text-[var(--ink)]'
            }`}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}

export function PublicSiteFooter({ locale, currentRoute, currentPath, alternatePath }: PublicSiteTopbarProps) {
  const isZh = locale === 'zh-CN';
  const [emailCopied, setEmailCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const resolvedPath = currentPath ?? DEFAULT_PATH_MAP[currentRoute][locale];
  const altPath = resolvePublicAlternatePath(resolvedPath, locale, alternatePath);
  const nextLocale: SeoLocale = isZh ? 'en' : 'zh-CN';
  const p = (en: string, zh: string) => (isZh ? zh : en);

  useEffect(() => () => { if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current); }, []);

  const handleCopyEmail = async () => {
    if (!(await copyTextWithFallback(CONTACT_EMAIL))) return;
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setEmailCopied(true);
    copyTimerRef.current = window.setTimeout(() => { setEmailCopied(false); copyTimerRef.current = null; }, 1800);
  };

  return (
    <footer id="landing-footer" className="border-t border-[var(--sep)] py-8">
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4 px-5 text-xs text-[var(--ink-2)] sm:px-6">
        <div className="inline-flex items-center gap-2 font-semibold text-[var(--ink)]">
          <img src="/logo.svg" alt="" width={20} height={20} />
          <span>MuseDesk</span>
          <span className="font-normal text-[var(--ink-3)]">· {p('Local-first workspace for Claude Code & Codex', '本地优先的多引擎 AI 编程工作台')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link to="/app" className="hover:text-[var(--ink)]">{p('Workbench', '工作台')}</Link>
          <Link to="/demo" className="hover:text-[var(--ink)]">{p('Demo', '演示')}</Link>
          <Link to={isZh ? '/zh/use-cases' : '/use-cases'} className="hover:text-[var(--ink)]">{p('Use Cases', '场景')}</Link>
          <Link to={isZh ? '/zh/vs' : '/vs'} className="hover:text-[var(--ink)]">{p('Compare', '对比')}</Link>
          <Link to={isZh ? '/zh/guides' : '/guides'} className="hover:text-[var(--ink)]">{p('Guides', '指南')}</Link>
          <Link to={isZh ? '/zh/faq' : '/faq'} className="hover:text-[var(--ink)]">{p('FAQ', '常见问题')}</Link>
          <Link to={altPath} onClick={() => useI18nStore.getState().setLocale(nextLocale)} className="hover:text-[var(--ink)]">{isZh ? 'English' : '中文'}</Link>
          <a href={`${GITHUB_REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--ink)]">PolyForm NC 1.0</a>
          <span className="inline-flex items-center gap-1.5">
            <Mail size={12} className="text-[var(--accent)]" />
            <span className="font-mono text-[var(--ink)]">{CONTACT_EMAIL}</span>
            <button
              type="button"
              onClick={() => void handleCopyEmail()}
              aria-label={p('Copy email', '复制邮箱')}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
            >
              {emailCopied ? <Check size={11} /> : <Copy size={11} />}
              <span>{emailCopied ? p('Copied', '已复制') : p('Copy', '复制')}</span>
            </button>
          </span>
        </div>
      </div>
    </footer>
  );
}
