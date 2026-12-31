import { useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock, Play, RefreshCw, Users } from 'lucide-react';
import { AgentAvatar, EnginePill, GroupAvatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n';
import type { EngineKey } from '@/types/musedesk';
import {
  HERO_ENGINE_INFO,
  HERO_WORKSPACES,
  SCHEDULED_TASKS_DEMO,
  SWAP_ENGINE_OPTIONS,
} from './landingStageData';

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

  const activeWs = HERO_WORKSPACES[selectedWsIdx] ?? HERO_WORKSPACES[0];
  const activeEngineOption =
    SWAP_ENGINE_OPTIONS.find((opt) => opt.key === selectedEngine) ?? SWAP_ENGINE_OPTIONS[0];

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

          {/* 3-Tab Pill Bar */}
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

        {/* Unified Interactive Stage */}
        <div
          data-testid="team-capabilities-stage"
          className="mx-auto mt-7 max-w-[920px] overflow-hidden rounded-[22px] border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-[0_18px_50px_-24px_rgba(15,23,42,0.14)] sm:p-6"
        >
          {tab === 'group' && (
            <div id="cap-panel-group" role="tabpanel" aria-labelledby="cap-tab-group" tabIndex={0} data-testid="cap-panel-group" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sep)] pb-3">
                <div>
                  <h3 className="text-[16px] font-bold text-[var(--ink)]">
                    {pick('按项目分空间，群内 AI 员工各干各的', 'Separate spaces, clear group roles')}
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--ink-2)]">
                    {pick('不同空间的记忆与文件完全分开，互不串味。', 'Each space keeps its own memory and files separate.')}
                  </p>
                </div>
                <div className="inline-flex rounded-full bg-[var(--fill)] p-0.5">
                  {HERO_WORKSPACES.map((ws, idx) => (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => setSelectedWsIdx(idx)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                        selectedWsIdx === idx
                          ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                          : 'text-[var(--ink-2)]'
                      }`}
                    >
                      {pick(ws.name.zh, ws.name.en)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-3.5 py-2.5">
                <GroupAvatar fallbackName={pick(activeWs.groupName.zh, activeWs.groupName.en)} threadId={activeWs.id} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-[var(--ink)]">
                    {pick(activeWs.groupName.zh, activeWs.groupName.en)}
                  </div>
                  <div className="text-[11px] text-[var(--ink-2)]">
                    {pick(`仅在「${activeWs.name.zh}」内协作`, `Scoped strictly to ${activeWs.name.en}`)}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)]">
                  <Users size={12} />
                  {pick(`${activeWs.agents.length} 位员工`, `${activeWs.agents.length} agents`)}
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                {activeWs.agents.map((ag) => (
                  <div key={ag.rawId} className="rounded-2xl border border-[var(--sep)] bg-[var(--bg)]/55 p-3">
                    <div className="flex items-center gap-2.5">
                      <AgentAvatar name={pick(ag.name.zh, ag.name.en)} grad={ag.grad} rawId={ag.rawId} size={34} status={ag.status} />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-[var(--ink)]">{pick(ag.name.zh, ag.name.en)}</div>
                        <div className="truncate text-[11px] text-[var(--ink-2)]">{pick(ag.role.zh, ag.role.en)}</div>
                      </div>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <EnginePill engine={ag.engine} info={HERO_ENGINE_INFO[ag.engine]} />
                      <span className="text-[10.5px] font-medium text-[var(--ink-3)]">
                        {ag.status === 'working' ? pick('执行中', 'Working') : pick('待命', 'Ready')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'swap' && (
            <div id="cap-panel-swap" role="tabpanel" aria-labelledby="cap-tab-swap" tabIndex={0} data-testid="cap-panel-swap" className="space-y-4">
              <div className="border-b border-[var(--sep)] pb-3">
                <h3 className="text-[16px] font-bold text-[var(--ink)]">
                  {pick('额度用完，换个模型接着干', 'Hit a quota? Switch models mid-thread')}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--ink-2)]">
                  {pick('同一段对话随时切换模型，前面说过的背景与文件直接续上。', 'Swap models in the same thread without repeating context.')}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {SWAP_ENGINE_OPTIONS.map((opt) => {
                  const active = opt.key === selectedEngine;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      data-testid={`swap-engine-${opt.key}`}
                      aria-pressed={active}
                      onClick={() => setSelectedEngine(opt.key)}
                      className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--sep)] bg-[var(--bg)]/50 text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <RefreshCw size={12} />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-2xl border border-[var(--sep)] bg-[var(--bg)]/55 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <EnginePill engine={activeEngineOption.key} info={HERO_ENGINE_INFO[activeEngineOption.key]} />
                    <span className="text-xs font-semibold text-[var(--ink)]">
                      {pick(activeEngineOption.note.zh, activeEngineOption.note.en)}
                    </span>
                  </div>
                  <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    {pick('上下文完整续接', 'Context preserved')}
                  </span>
                </div>
                <p className="mt-3 text-[13px] leading-relaxed text-[var(--ink)]">
                  {pick(activeEngineOption.reply.zh, activeEngineOption.reply.en)}
                </p>
              </div>
            </div>
          )}

          {tab === 'cron' && (
            <div id="cap-panel-cron" role="tabpanel" aria-labelledby="cap-tab-cron" tabIndex={0} data-testid="cap-panel-cron" className="space-y-4">
              <div className="border-b border-[var(--sep)] pb-3">
                <h3 className="text-[16px] font-bold text-[var(--ink)]">
                  {pick('定好时间，日常巡检和周报自己跑', 'Set a schedule for daily scans & reports')}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--ink-2)]">
                  {pick('到点在本机自动执行，结果直接发到对应群里等你验收。', 'Runs locally on schedule and posts results to the assigned group.')}
                </p>
              </div>

              <div className="space-y-2">
                {SCHEDULED_TASKS_DEMO.map((job) => {
                  const isOn = Boolean(enabledJobs[job.id]);
                  return (
                    <div
                      key={job.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--bg)]/55 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                            <Clock size={11} />
                            {pick(job.cron.zh, job.cron.en)}
                          </span>
                          <span className="text-xs font-bold text-[var(--ink)]">{pick(job.title.zh, job.title.en)}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">{pick(job.target.zh, job.target.en)}</div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setRanJobId(job.id)}
                          className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
                        >
                          <Play size={10} />
                          {ranJobId === job.id ? pick('已试跑', 'Triggered') : pick('试跑', 'Run')}
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isOn}
                          aria-label={pick(`切换定时任务：${job.title.zh}`, `Toggle scheduled task: ${job.title.en}`)}
                          onClick={() => setEnabledJobs((prev) => ({ ...prev, [job.id]: !prev[job.id] }))}
                          className={`relative h-6 w-10 rounded-full transition ${
                            isOn ? 'bg-[var(--accent)]' : 'bg-[var(--fill-strong)]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-xs transition ${
                              isOn ? 'left-4.5' : 'left-0.5'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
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
