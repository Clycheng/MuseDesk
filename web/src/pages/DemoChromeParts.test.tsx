import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { type Locale, useI18nStore } from '@/lib/i18n';
import type { ImeGuardHandle } from '@/lib/imeGuard';
import { DemoComposerBar, DemoHeaderBar } from './DemoChromeParts';
import { getDemoScenarioSeed } from './demoScenarioData';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const CJK_RE = /[\u4e00-\u9fff]/;
const noop = () => {};
const mockIme: ImeGuardHandle = {
  onCompositionStart: noop,
  onCompositionEnd: noop,
  shouldSuppressConfirmKey: () => false,
};

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('DemoChromeParts (pure Node renderToStaticMarkup)', () => {
  it('renders DemoHeaderBar in zh-CN and en (group + DM) with zero CJK in English mode', () => {
    useI18nStore.setState({ locale: 'en' });
    const enSeed = getDemoScenarioSeed('engineering', false);
    const pickEn = (_zh: string, en: string) => en;
    const tEn = (k: string) => (k === 'nav.openApp' ? 'Open App' : k);
    const agentByIdEn = (id: string) => enSeed.agents.find((a) => a.id === id);

    const enGroupHtml = renderToStaticMarkup(
      <MemoryRouter>
        <DemoHeaderBar
          host={enSeed.host} agents={enSeed.agents} activeThread={enSeed.threads[0]} scenario="engineering"
          flashText={null} agentById={agentByIdEn} onSelectScenario={noop} onSwapEngine={noop}
          onOpenDiff={noop} onOpenSettings={noop} t={tEn} pick={pickEn}
        />
      </MemoryRouter>,
    );
    expect(enGroupHtml).toContain('Engineering Example');
    expect(enGroupHtml).toContain('hidden shrink-0 md:block');
    expect(enGroupHtml).toContain('href="/app"');
    expect(enGroupHtml).not.toMatch(CJK_RE);

    const dmThread = enSeed.threads.find((th) => th.type === 'dm')!;
    const enDmHtml = renderToStaticMarkup(
      <MemoryRouter>
        <DemoHeaderBar
          host={enSeed.host} agents={enSeed.agents} activeThread={dmThread} scenario="engineering"
          flashText={null} agentById={agentByIdEn} onSelectScenario={noop} onSwapEngine={noop}
          onOpenDiff={noop} onOpenSettings={noop} t={tEn} pick={pickEn}
        />
      </MemoryRouter>,
    );
    expect(enDmHtml).toContain(agentByIdEn(dmThread.agentId)!.name);
    expect(enDmHtml).not.toMatch(CJK_RE);

    useI18nStore.setState({ locale: 'zh-CN' });
    const zhSeed = getDemoScenarioSeed('business', true);
    const zhHtml = renderToStaticMarkup(
      <MemoryRouter>
        <DemoHeaderBar
          host={zhSeed.host} agents={zhSeed.agents} activeThread={zhSeed.threads[0]} scenario="business"
          flashText={null} agentById={(id) => zhSeed.agents.find((a) => a.id === id)} onSelectScenario={noop}
          onSwapEngine={noop} onOpenDiff={noop} onOpenSettings={noop} t={() => '进入工作台'} pick={(zh) => zh}
        />
      </MemoryRouter>,
    );
    expect(zhHtml).toContain('商业决策与内容组');
    expect(zhHtml).toContain('独立空间协作');
    expect(zhHtml).toContain('产出文件');
  });

  it('toggles safe-pb by keyboardOpen and preserves text-[16px] and send button active styling', () => {
    const pickZh = (zh: string) => zh;
    const closedEmpty = renderToStaticMarkup(
      <DemoComposerBar input="" onChangeInput={noop} onSend={noop} keyboardOpen={false} ime={mockIme} pick={pickZh} />,
    );
    expect(closedEmpty).toContain('safe-pb');
    expect(closedEmpty).toContain('text-[16px]');
    expect(closedEmpty).toContain('shrink-0 border-t');
    expect(closedEmpty).toContain('bg-[var(--fill)] text-[var(--ink-3)]');

    const openFilled = renderToStaticMarkup(
      <DemoComposerBar input="帮我整理周报" onChangeInput={noop} onSend={noop} keyboardOpen={true} ime={mockIme} pick={pickZh} />,
    );
    expect(openFilled).not.toContain('safe-pb');
    expect(openFilled).toContain('text-[16px]');
    expect(openFilled).toContain('bg-[var(--accent)] text-white');
  });
});
