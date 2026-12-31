import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { type Locale, useI18nStore } from '@/lib/i18n';
import { ReplayControlsFooter, ReplayTimelineList } from './ReplayStageView';
import { REPLAY_SCENARIOS } from './scenarioReplayData';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const noop = () => {};

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('ReplayStageView (pure Node renderToStaticMarkup)', () => {
  it('marks active vs historical steps cleanly in ReplayTimelineList', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const steps = REPLAY_SCENARIOS[0].steps.slice(0, 3);
    const html = renderToStaticMarkup(<ReplayTimelineList visibleSteps={steps} safeActiveStep={2} />);
    expect(html).toContain('data-testid="replay-timeline"');
    expect(html).toContain(`data-testid="replay-step-${steps[0].id}" data-active="false"`);
    expect(html).toContain(`data-testid="replay-step-${steps[1].id}" data-active="false"`);
    expect(html).toContain(`data-testid="replay-step-${steps[2].id}" data-active="true"`);
    expect(html).toContain('当前步骤');
  });

  it('renders ReplayControlsFooter playing, end-of-replay, and initial states across zh-CN and en', () => {
    const steps = REPLAY_SCENARIOS[0].steps;

    useI18nStore.setState({ locale: 'zh-CN' });
    const playingHtml = renderToStaticMarkup(
      <MemoryRouter>
        <ReplayControlsFooter
          steps={steps} safeActiveStep={1} isPlaying={true} isAtEnd={false}
          onTogglePlay={noop} onNextStep={noop} onReset={noop} onSelectStep={noop}
        />
      </MemoryRouter>,
    );
    expect(playingHtml).toContain('data-testid="replay-play-toggle"');
    expect(playingHtml).toContain('暂停回放');
    expect(playingHtml).not.toMatch(/data-testid="replay-next-step"[^>]*\bdisabled=""/);
    expect(playingHtml).toContain('data-testid="replay-reset"');
    expect(playingHtml).toContain('data-testid="replay-dot-1"');
    expect(playingHtml).toContain('aria-current="step"');
    expect(playingHtml).toContain('data-testid="replay-cta-demo"');
    expect(playingHtml).toContain('data-testid="replay-cta-app"');

    const atEndZh = renderToStaticMarkup(
      <MemoryRouter>
        <ReplayControlsFooter
          steps={steps} safeActiveStep={steps.length - 1} isPlaying={false} isAtEnd={true}
          onTogglePlay={noop} onNextStep={noop} onReset={noop} onSelectStep={noop}
        />
      </MemoryRouter>,
    );
    expect(atEndZh).toContain('重新播放');
    expect(atEndZh).toMatch(/data-testid="replay-next-step"[^>]*\bdisabled=""/);

    useI18nStore.setState({ locale: 'en' });
    const initEn = renderToStaticMarkup(
      <MemoryRouter>
        <ReplayControlsFooter
          steps={steps} safeActiveStep={0} isPlaying={false} isAtEnd={false}
          onTogglePlay={noop} onNextStep={noop} onReset={noop} onSelectStep={noop}
        />
      </MemoryRouter>,
    );
    expect(initEn).toContain('>Play<');
    expect(initEn).toContain('>Next Step<');
    expect(initEn).toContain('>Reset<');
    expect(initEn).toContain('Try Full Demo');
    expect(initEn).toContain('Open Workbench');
  });
});
