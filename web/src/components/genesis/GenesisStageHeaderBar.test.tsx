import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import {
  advanceMonotonicProgress,
  GenesisStageHeaderBar,
  type GenesisStageTrack,
  resolveNodeVersionLabel,
} from './GenesisStageHeaderBar';

const SAMPLE_TRACKS: GenesisStageTrack[] = [
  { key: 'intent', label: '理解需求', done: true },
  { key: 'forge', label: '锻造能力', done: false },
  { key: 'ready', label: '完成入职', done: false },
];

describe('GenesisStageHeaderBar & pure helpers (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('keeps progress monotonic per gid, resets on gid change, and locks 100 at convergingStep 4', () => {
    const step1 = advanceMonotonicProgress({ gid: '', value: 0 }, 'g1', 42, 0);
    expect(step1).toEqual({ nextRef: { gid: 'g1', value: 42 }, displayProgress: 42 });

    const regressed = advanceMonotonicProgress(step1.nextRef, 'g1', 25, 0);
    expect(regressed).toEqual({ nextRef: { gid: 'g1', value: 42 }, displayProgress: 42 });

    const advanced = advanceMonotonicProgress(regressed.nextRef, 'g1', 68, 2);
    expect(advanced).toEqual({ nextRef: { gid: 'g1', value: 68 }, displayProgress: 68 });

    const converged = advanceMonotonicProgress(advanced.nextRef, 'g1', 70, 4);
    expect(converged).toEqual({ nextRef: { gid: 'g1', value: 70 }, displayProgress: 100 });

    const switched = advanceMonotonicProgress(converged.nextRef, 'g2', 12, 0);
    expect(switched).toEqual({ nextRef: { gid: 'g2', value: 12 }, displayProgress: 12 });
  });

  it('formats node version labels with v-prefix and fallback', () => {
    expect(resolveNodeVersionLabel('0.6.96', '旧版本')).toBe('v0.6.96');
    expect(resolveNodeVersionLabel('v0.6.96', '旧版本')).toBe('v0.6.96');
    expect(resolveNodeVersionLabel('   ', '旧版本')).toBe('旧版本');
    expect(resolveNodeVersionLabel(undefined, 'Legacy')).toBe('Legacy');
  });

  it('hides genesis-bg-btn when isError=true and renders genesis-confirm-cancel when cancelConfirmOpen=true', () => {
    const normalHtml = renderToStaticMarkup(
      <GenesisStageHeaderBar
        tracks={SAMPLE_TRACKS}
        activeTrackKey="forge"
        isError={false}
        isMobile={false}
        cancelConfirmOpen={false}
        onMinimize={vi.fn()}
        onRequestCancel={vi.fn()}
        onDismissCancel={vi.fn()}
        onConfirmCancel={vi.fn()}
      />,
    );
    expect(normalHtml).toContain('data-testid="genesis-bg-btn"');
    expect(normalHtml).toContain('data-testid="genesis-cancel-btn"');
    expect(normalHtml).not.toContain('data-testid="genesis-confirm-cancel"');

    const errorConfirmHtml = renderToStaticMarkup(
      <GenesisStageHeaderBar
        tracks={SAMPLE_TRACKS}
        activeTrackKey="forge"
        isError
        isMobile
        cancelConfirmOpen
        onMinimize={vi.fn()}
        onRequestCancel={vi.fn()}
        onDismissCancel={vi.fn()}
        onConfirmCancel={vi.fn()}
      />,
    );
    expect(errorConfirmHtml).not.toContain('data-testid="genesis-bg-btn"');
    expect(errorConfirmHtml).toContain('data-testid="genesis-cancel-btn"');
    expect(errorConfirmHtml).toContain('data-testid="genesis-confirm-cancel"');
  });
});
