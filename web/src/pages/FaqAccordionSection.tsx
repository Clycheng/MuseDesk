import { ChevronDown } from 'lucide-react';
import type { SeoLocale } from '@/content/seoRegistry';
import { renderInline } from '@/pages/SeoMarkdownBlocks';

export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
}

export interface FaqGroup {
  id: string;
  title: string;
  items: FaqEntry[];
}

export function parseFaqGroups(markdown: string): FaqGroup[] {
  const lines = markdown.split(/\r?\n/);
  const groups: FaqGroup[] = [];
  let currentGroup: FaqGroup | null = null;
  let qSeq = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const h3 = lines[i].match(/^###\s+(.+)$/);
    if (h3) {
      currentGroup = {
        id: `faq-group-${groups.length + 1}`,
        title: h3[1].trim(),
        items: [],
      };
      groups.push(currentGroup);
      continue;
    }

    const h4 = lines[i].match(/^####\s+(?:\d+\.\s+)?(.+)$/);
    if (h4) {
      const answerLines: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        if (/^#{2,4}\s+|^---\s*$/.test(lines[j])) break;
        if (lines[j].trim()) answerLines.push(lines[j].trim());
      }
      if (!currentGroup) {
        currentGroup = { id: 'faq-group-1', title: 'FAQ', items: [] };
        groups.push(currentGroup);
      }
      qSeq += 1;
      currentGroup.items.push({
        id: `faq-q-${qSeq}`,
        question: h4[1].trim(),
        answer: answerLines.join(' '),
      });
    }
  }
  return groups;
}

export function FaqAccordionSection({ markdown, locale }: { markdown: string; locale: SeoLocale }) {
  const isZh = locale === 'zh-CN';
  const groups = parseFaqGroups(markdown);

  return (
    <div data-testid="faq-accordion-section">
      <header className="mb-8">
        <h1 className="text-[clamp(30px,4.4vw,44px)] leading-[1.12] font-extrabold tracking-[-0.036em] text-[var(--ink)]">
          {isZh ? 'MuseDesk 常见问题' : 'MuseDesk FAQ'}
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-2)]">
          {isZh
            ? '关于限流换模型、一台电脑双号分库、手机与微信远程审批、iOS 现状与 PolyForm NC 1.0 免费边界的官方直答。'
            : 'Direct product answers on mid-task Codex handoff, separate local databases, remote approvals, iOS status, and PolyForm NC 1.0 licensing.'}
        </p>

        <nav
          aria-label={isZh ? '问题分组目录' : 'FAQ categories'}
          data-testid="faq-group-pills"
          className="mt-5 flex flex-wrap gap-2"
        >
          {groups.map((group) => (
            <a
              key={group.id}
              href={`#${group.id}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink)] transition hover:border-[#0055E5]/60 hover:text-[#0055E5]"
            >
              <span>{group.title}</span>
              <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)]">
                {group.items.length}
              </span>
            </a>
          ))}
        </nav>
      </header>

      <div className="space-y-10">
        {groups.map((group) => (
          <section key={group.id} id={group.id} data-testid={group.id} className="scroll-mt-24">
            <h2 className="mb-3.5 text-lg font-bold tracking-tight text-[var(--ink)] sm:text-xl">
              {group.title}
            </h2>
            <div className="space-y-3">
              {group.items.map((item) => (
                <details
                  key={item.id}
                  open
                  data-testid={item.id}
                  className="group rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] px-5 py-4 shadow-2xs transition open:border-[var(--sep)]"
                >
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-3 text-[15px] leading-snug font-semibold text-[var(--ink)] [&::-webkit-details-marker]:hidden">
                    <span>{renderInline(item.question, `${item.id}-q`)}</span>
                    <ChevronDown
                      size={16}
                      className="mt-0.5 shrink-0 text-[var(--ink-3)] transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <p className="mt-3 border-t border-[var(--sep)]/70 pt-3 text-[14.5px] leading-7 text-[var(--ink-2)]">
                    {renderInline(item.answer, `${item.id}-a`)}
                  </p>
                </details>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
