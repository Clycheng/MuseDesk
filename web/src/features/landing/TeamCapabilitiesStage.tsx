import { useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { EngineKey } from '@/types/musedesk';
import { SCHEDULED_TASKS_DEMO } from './landingStageData';
import {
  CronCapabilityPanel,
  GroupCapabilityPanel,
  SwapCapabilityPanel,
  toggleJobEnabledMap,
} from './TeamCapabilityPanels';

export type CapabilityTab = 'group' | 'swap' | 'cron';

const CAPABILITY_TAB_ORDER: readonly CapabilityTab[] = ['group', 'swap', 'cron'];

export function resolveNextCapabilityTab(current: CapabilityTab, key: string): CapabilityTab | null {
  const idx = CAPABILITY_TAB_ORDER.indexOf(current);
  if (idx < 0) return null;
  if (key === 'ArrowRight') return CAPABILITY_TAB_ORDER[(idx + 1) % CAPABILITY_TAB_ORDER.length];
  if (key === 'ArrowLeft') return CAPABILITY_TAB_ORDER[(idx - 1 + CAPABILITY_TAB_ORDER.length) % CAPABILITY_TAB_ORDER.length];
  if (key === 'Home') return CAPABILITY_TAB_ORDER[0];
  if (key === 'End') return CAPABILITY_TAB_ORDER[CAPABILITY_TAB_ORDER.length - 1];
  return null;
}

export function TeamCapabilitiesStage({ initialTab = 'group' }: { initialTab?: CapabilityTab } = {}) {
  const { pick, locale } = useT();
  const [tab, setTab] = useState<CapabilityTab>(initialTab);
  const [selectedWsIdx, setSelectedWsIdx] = useState(0);
  const [selectedEngine, setSelectedEngine] = useState<EngineKey>('Codex');
  const [enabledJobs, setEnabledJobs] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(SCHEDULED_TASKS_DEMO.map((j) => [j.id, j.defaultOn])),
  );
  const [ranJobId, setRanJobId] = useState<string | null>(null);
  const tabRefs = useRef<Partial<Record<CapabilityTab, HTMLButtonElement | null>>>({});

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, current: CapabilityTab) => {
    const next = resolveNextCapabilityTab(current, e.key);
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const tabs: Array<{ id: CapabilityTab; label: string }> = [
    { id: 'group', label: pick('建群分工', 'Group Roles') },
    { id: 'swap', label: pick('换模型不断片', 'Hot Model Swap') },
    { id: 'cron', label: pick('定时自己跑', 'Scheduled Runs') },
  ];

  return (
    <section
      id="capabilities"
      data-testid="landing-screen-3"
      className="border-t border-[var(--sep)] py-16 sm:py-20"
    >
      <div className="mx-auto max-w-[1120px] px-5 sm:px-6">
        <div className="mx-auto max-w-[680px] text-center">
          <h2 className="text-[clamp(30px,3.8vw,46px)] leading-[1.12] font-extrabold tracking-[-0.038em] text-[var(--ink)]">
            {pick('带一群 AI员工，像拉微信群一样顺手', 'Lead AI agents like a group chat')}
          </h2>
          <p className="mt-3 text-[15.5px] text-[var(--ink-2)]">
            {pick('工作台免费，自带模型账号直连，随手扩编。', 'Free workbench with your own AI accounts, ready to scale.')}
          </p>

          <div
            role="tablist"
            aria-label={pick('核心能力切换', 'Capabilities')}
            className="mt-6 inline-flex flex-wrap justify-center gap-1.5 rounded-full bg-[var(--fill)] p-1"
          >
            {tabs.map((item) => {
              const selected = tab === item.id;
              return (
                <button
                  key={item.id}
                  ref={(el) => { tabRefs.current[item.id] = el; }}
                  id={`cap-tab-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`cap-panel-${item.id}`}
                  tabIndex={selected ? 0 : -1}
                  data-testid={`cap-tab-${item.id}`}
                  onClick={() => setTab(item.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, item.id)}
                  className={`h-9 rounded-full px-4 text-xs font-semibold transition sm:text-[13px] ${selected ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div
          data-testid="team-capabilities-stage"
          className="mx-auto mt-7 max-w-[920px] overflow-hidden rounded-[22px] border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-[0_18px_50px_-24px_rgba(15,23,42,0.14)] sm:p-6"
        >
          {tab === 'group' && (
            <GroupCapabilityPanel selectedWsIdx={selectedWsIdx} onSelectWsIdx={setSelectedWsIdx} />
          )}
          {tab === 'swap' && (
            <SwapCapabilityPanel selectedEngine={selectedEngine} onSelectEngine={setSelectedEngine} />
          )}
          {tab === 'cron' && (
            <CronCapabilityPanel
              enabledJobs={enabledJobs}
              ranJobId={ranJobId}
              onRunJob={setRanJobId}
              onToggleJob={(jobId) => setEnabledJobs((prev) => toggleJobEnabledMap(prev, jobId))}
            />
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)] pt-3 text-xs">
            <span className="text-[var(--ink-3)]">{pick('所有功能均在真实工作台内可用', 'All flows available in the real workbench')}</span>
            <div className="flex flex-wrap items-center gap-4">
              <Link
                to={locale === 'zh-CN' ? '/zh/use-cases' : '/use-cases'}
                data-testid="landing-use-cases-link"
                className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline underline-offset-4"
              >
                <span>{pick('查看 9 大特性与使用场景 →', 'Explore all 9 capabilities & workflows →')}</span>
              </Link>
              <Link to="/demo" className="inline-flex items-center gap-1 font-semibold text-[var(--ink-2)] hover:text-[var(--ink)] hover:underline underline-offset-4">
                <span>{pick('去浏览器试试', 'Try in browser')}</span>
                <ArrowRight size={13} />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
