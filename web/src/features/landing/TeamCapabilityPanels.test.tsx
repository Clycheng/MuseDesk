import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import { HERO_WORKSPACES, SCHEDULED_TASKS_DEMO, SWAP_ENGINE_OPTIONS } from './landingStageData';
import {
  CronCapabilityPanel,
  GroupCapabilityPanel,
  SwapCapabilityPanel,
  toggleJobEnabledMap,
} from './TeamCapabilityPanels';

describe('TeamCapabilityPanels pure helper & SSR rendering', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('toggles job enabled state immutably without mutating original map', () => {
    const prev = { job_a: true, job_b: false };
    const nextOff = toggleJobEnabledMap(prev, 'job_a');
    expect(nextOff).toEqual({ job_a: false, job_b: false });
    expect(prev).toEqual({ job_a: true, job_b: false });

    const nextOn = toggleJobEnabledMap(prev, 'job_b');
    expect(nextOn).toEqual({ job_a: true, job_b: true });

    const nextNew = toggleJobEnabledMap(prev, 'job_c');
    expect(nextNew).toEqual({ job_a: true, job_b: false, job_c: true });
  });

  it('renders GroupCapabilityPanel with workspace group header and agent cards', () => {
    const ws = HERO_WORKSPACES[0];
    const html = renderToStaticMarkup(<GroupCapabilityPanel selectedWsIdx={0} onSelectWsIdx={() => {}} />);

    expect(html).toContain('data-testid="cap-panel-group"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain(ws.groupName.zh);
    expect(html).toContain(ws.agents[0].name.zh);
    expect(html).toContain(`${ws.agents.length} 位员工`);
  });

  it('renders SwapCapabilityPanel with swap-engine-* aria-pressed states and preserved context badge', () => {
    const selected = SWAP_ENGINE_OPTIONS[0];
    const other = SWAP_ENGINE_OPTIONS[1];
    const html = renderToStaticMarkup(
      <SwapCapabilityPanel selectedEngine={selected.key} onSelectEngine={() => {}} />,
    );

    expect(html).toContain('data-testid="cap-panel-swap"');
    expect(html).toContain(`data-testid="swap-engine-${selected.key}" aria-pressed="true"`);
    expect(html).toContain(`data-testid="swap-engine-${other.key}" aria-pressed="false"`);
    expect(html).toContain('上下文完整续接');
    expect(html).toContain(selected.reply.zh);
  });

  it('renders CronCapabilityPanel switch aria-checked states and triggered label for ranJobId', () => {
    const first = SCHEDULED_TASKS_DEMO[0];
    const second = SCHEDULED_TASKS_DEMO[1];
    const html = renderToStaticMarkup(
      <CronCapabilityPanel
        enabledJobs={{ [first.id]: true, [second.id]: false }}
        ranJobId={first.id}
        onRunJob={() => {}}
        onToggleJob={() => {}}
      />,
    );

    expect(html).toContain('data-testid="cap-panel-cron"');
    expect(html).toContain('role="switch" aria-checked="true"');
    expect(html).toContain('role="switch" aria-checked="false"');
    expect(html).toContain('已试跑');
    expect(html).toContain('试跑');
  });
});
