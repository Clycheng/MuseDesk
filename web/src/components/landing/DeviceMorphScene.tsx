import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValueEvent, useScroll, useSpring, useTransform } from 'framer-motion';
import { Check, Laptop, ShieldAlert, Smartphone, Sparkles } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';

export function DeviceMorphScene() {
  const { pick } = useT();
  const sectionRef = useRef<HTMLElement>(null);

  const [viewIdx, setViewIdx] = useState<0 | 1>(0);
  const [approved, setApproved] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true,
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });
  const smoothP = useSpring(scrollYProgress, { stiffness: 150, damping: 28, restDelta: 0.0005 });

  // Continuous morph t in [0, 1] from Desktop wide workspace -> Portrait Phone frame
  const morph = useTransform(smoothP, [0.1, 0.84], [0, 1]);
  const frameMaxWidth = useTransform(morph, [0, 1], [660, 348]);
  const frameRadius = useTransform(morph, [0, 1], [28, 44]);
  const sidebarWidth = useTransform(morph, [0, 0.55], [192, 0]);
  const sidebarOpacity = useTransform(morph, [0, 0.42], [1, 0]);
  const mobileBarOpacity = useTransform(morph, [0.55, 0.92], [0, 1]);
  const mobileBarHeight = useTransform(morph, [0.55, 0.92], [0, 44]);

  useMotionValueEvent(morph, 'change', (v) => {
    const next: 0 | 1 = v < 0.5 ? 0 : 1;
    setViewIdx((prev) => (prev === next ? prev : next));
  });

  const selectView = (idx: 0 | 1) => {
    setViewIdx(idx);
    const el = sectionRef.current;
    if (!el || window.innerWidth < 1024) return;
    const totalScrollable = el.offsetHeight - window.innerHeight;
    const targetP = idx === 0 ? 0.06 : 0.88;
    const top = el.getBoundingClientRect().top + window.scrollY + totalScrollable * targetP;
    window.scrollTo({ top, behavior: 'smooth' });
  };

  const views = [
    {
      title: pick('坐回桌前是大屏：一个窗口管好所有 Agent', 'At your desk: manage every agent in one window'),
      body: pick(
        '左侧直接看清每位 Agent 在干什么，中间在群聊或私信里分派前后端任务，不用在好几个终端窗口之间来回切换。',
        'See every agent’s live status in the sidebar while assigning frontend, backend, and test work from one clean workspace.',
      ),
      icon: Laptop,
    },
    {
      title: pick('走出门去装口袋：手机微信飞书都能批', 'On the go: follow up and approve from anywhere'),
      body: pick(
        '离开电脑后，页面自动收拢成单手好点的手机视图，也支持微信 ClawBot 和飞书直连。指令经 443 加密通道回到家里电脑执行，源码和密钥始终留在本机。',
        'Away from your desk, the workspace folds into a thumb-friendly mobile view alongside WeChat ClawBot and Feishu. Commands run on your home computer over :443 while source code and keys stay local.',
      ),
      icon: Smartphone,
    },
  ];

  const agents = [
    { name: pick('负责人', 'Lead'), engine: 'Antigravity', status: pick('协调中', 'Coordinating'), busy: true },
    { name: pick('前端', 'Frontend'), engine: 'Claude Code', status: pick('已就绪', 'Ready'), busy: false },
    { name: pick('后端', 'Backend'), engine: 'Codex', status: pick('待审批', 'Needs OK'), warn: true },
  ];

  return (
    <section
      id="platforms"
      ref={sectionRef}
      data-mood="teal"
      data-chapter="platforms"
      className="md-scene-device relative"
    >
      <div className="md-pin">
        <div className="mx-auto w-full max-w-[1180px] px-5 py-16 sm:px-6 lg:py-0">
          <div className="grid items-center gap-10 lg:grid-cols-[0.82fr_1.18fr] lg:gap-14">
            {/* Left Copy Column with FlClash-style Scroll-Synced Accordion Views */}
            <div>
              <span
                className="inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
                style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
              >
                {pick('跨端协同 · 本地优先', 'Remote Control · Local First')}
              </span>
              <h2 className="mt-4 text-[clamp(30px,3.6vw,50px)] leading-[1.12] font-extrabold tracking-[-0.035em] text-[var(--ink)]">
                {pick('远程管得到进度，', 'Steer progress anywhere,')}
                <br />
                {pick('代码出不了本机。', 'keep code on your machine.')}
              </h2>

              <div className="md-views mt-7">
                {views.map((v, i) => {
                  const on = viewIdx === i;
                  const Icon = v.icon;
                  return (
                    <div key={v.title} className={`md-view ${on ? 'on' : ''}`}>
                      <h3>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => selectView(i as 0 | 1)}
                          className="md-view-btn flex items-center gap-2.5 text-[clamp(18px,1.55vw,23px)]"
                        >
                          <Icon size={18} style={{ color: on ? 'var(--mood-accent)' : 'var(--ink-2)' }} />
                          <span>{v.title}</span>
                        </button>
                      </h3>
                      <div className="md-view-body">
                        <p>{v.body}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2 text-[12px] font-semibold text-[var(--ink-2)]">
                {[
                  pick('443 纯出站加密', 'Outbound :443 TLS'),
                  pick('微信 ClawBot 直连', 'WeChat ClawBot'),
                  pick('飞书 / Lark 长连接', 'Feishu / Lark WS'),
                ].map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--mood-accent)' }} />
                    <span>{tag}</span>
                  </span>
                ))}
              </div>

              <div className="mt-4 flex items-center gap-2 text-[13px] text-[var(--ink-2)]">
                <span className="h-2 w-2 rounded-full" style={{ background: 'var(--mood-accent)' }} />
                <span>
                  {pick('右侧演示可直接点击「允许执行」体验审批反馈', 'Try clicking “Approve” inside the live preview on the right')}
                </span>
              </div>
            </div>

            {/* Right Stage: Continuous Morphing Live Workspace (Desktop <-> Phone) */}
            <div className="flex justify-center">
              <motion.div
                style={{
                  maxWidth: isDesktop ? frameMaxWidth : viewIdx === 1 ? 356 : 660,
                  borderRadius: isDesktop ? frameRadius : viewIdx === 1 ? 38 : 26,
                  background: 'var(--mood-surface)',
                }}
                className="w-full overflow-hidden p-3.5 shadow-[0_36px_84px_-28px_rgba(12,18,34,0.24)] ring-1 ring-black/6 backdrop-blur-xl transition-[max-width,border-radius] duration-500 lg:transition-none dark:ring-white/10"
              >
                {/* Top Device Chrome */}
                <div className="mb-3 flex items-center justify-between px-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                  </div>
                  <div className="inline-flex items-center gap-2 rounded-full bg-[#0d1018] px-3 py-1 text-[11px] font-semibold text-white">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    <span>{pick('Mac mini · 代码留本机', 'Mac mini · Code Stays Local')}</span>
                  </div>
                  <div className="text-[11px] font-semibold text-[var(--ink-2)]">
                    {viewIdx === 0 ? pick('桌面视图', 'Desktop') : pick('手机视图', 'Mobile')}
                  </div>
                </div>

                {/* Inner Workspace Body */}
                <div className="flex gap-3">
                  {/* Morphing Left Sidebar (Smoothly collapses on scroll into phone view) */}
                  <motion.aside
                    style={{
                      width: isDesktop ? sidebarWidth : viewIdx === 0 ? 186 : 0,
                      opacity: isDesktop ? sidebarOpacity : viewIdx === 0 ? 1 : 0,
                    }}
                    className="hidden shrink-0 overflow-hidden sm:block"
                  >
                    <div
                      className="flex h-full w-[186px] flex-col gap-2 rounded-[20px] p-3"
                      style={{ background: 'var(--mood-block)' }}
                    >
                      <div className="px-1.5 text-[11px] font-semibold text-[var(--ink-2)]">
                        {pick('当前项目群', 'Project Thread')}
                      </div>
                      <div
                        className="flex items-center justify-between rounded-xl px-3 py-2 text-[12.5px] font-semibold text-white"
                        style={{ background: 'var(--mood-accent)' }}
                      >
                        <span className="truncate">MuseDesk Web</span>
                        <span className="text-[11px] opacity-85">3</span>
                      </div>

                      <div className="mt-1.5 px-1.5 text-[11px] font-semibold text-[var(--ink-2)]">Agents</div>
                      {agents.map((ag) => (
                        <div
                          key={ag.name}
                          className="flex items-center justify-between rounded-xl px-2.5 py-2 text-[12px]"
                          style={{ background: 'var(--mood-surface)' }}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-[var(--ink)]">{ag.name}</div>
                            <div className="truncate text-[10.5px] text-[var(--ink-2)]">{ag.engine}</div>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              ag.warn
                                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                : ag.busy
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : 'text-[var(--ink-2)]'
                            }`}
                          >
                            {ag.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </motion.aside>

                  {/* Main Thread Pane */}
                  <div
                    className="flex min-w-0 flex-1 flex-col gap-2.5 rounded-[22px] p-3.5"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {/* User Message */}
                    <div
                      className="max-w-[88%] self-end rounded-2xl rounded-br-sm px-3.5 py-2.5 text-[13px] font-medium text-white shadow-xs"
                      style={{ background: 'var(--mood-accent)' }}
                    >
                      {pick('把新字段迁移跑一下，确认测试全过再发版。', 'Run the schema migration and verify tests before deploying.')}
                    </div>

                    {/* Agent Reply */}
                    <div
                      className="max-w-[94%] self-start rounded-2xl rounded-bl-sm p-3 text-[12.5px] leading-relaxed"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <div className="mb-1 flex items-center gap-2 text-[11px] font-bold">
                        <Sparkles size={11} style={{ color: 'var(--mood-accent)' }} />
                        <span>{pick('后端 · Codex', 'Backend · Codex')}</span>
                      </div>
                      <p className="text-[var(--ink)]">
                        {pick(
                          '迁移脚本已核对完成，准备在测试库执行。由于涉及表结构变更，等待你确认。',
                          'Migration script is ready for the test database. Waiting for your approval before running.',
                        )}
                      </p>
                    </div>

                    {/* Interactive Live Approval Gate */}
                    <div
                      className="rounded-2xl p-3 text-[12.5px] ring-1 ring-amber-500/25"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-amber-600 dark:text-amber-400">
                        <ShieldAlert size={13} />
                        <span>{pick('需要人工确认', 'Approval required')}</span>
                      </div>
                      <code
                        className="mt-1.5 block truncate rounded-lg px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--ink)]"
                        style={{ background: 'var(--mood-block)' }}
                      >
                        pnpm db:migrate:test
                      </code>
                      <div className="mt-2.5 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setApproved(false)}
                          className="rounded-full px-3 py-1.5 text-[11.5px] font-semibold text-[var(--ink-2)] transition hover:text-[var(--ink)]"
                          style={{ background: 'var(--mood-block)' }}
                        >
                          {pick('暂缓', 'Decline')}
                        </button>
                        <motion.button
                          whileTap={{ scale: 0.94 }}
                          type="button"
                          onClick={() => setApproved(true)}
                          className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-[11.5px] font-semibold text-white shadow-xs transition"
                          style={{ background: approved ? '#16a34a' : 'var(--mood-accent)' }}
                        >
                          {approved && <Check size={12} strokeWidth={3} />}
                          <span>{approved ? pick('已允许', 'Approved') : pick('允许执行', 'Approve')}</span>
                        </motion.button>
                      </div>
                    </div>

                    <AnimatePresence>
                      {approved && (
                        <motion.div
                          initial={{ opacity: 0, height: 0, y: -4 }}
                          animate={{ opacity: 1, height: 'auto', y: 0 }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={APPLE_SPRING}
                          className="overflow-hidden rounded-xl bg-[#0e121b] px-3 py-2.5 font-mono text-[11px] text-emerald-400"
                        >
                          ✓ 2026_add_memory_index.sql applied (42ms) · 36/36 tests passed
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* Mobile Bottom Tab Bar (Slides smoothly into view when folded to Phone) */}
                <motion.div
                  style={{
                    opacity: isDesktop ? mobileBarOpacity : viewIdx === 1 ? 1 : 0,
                    height: isDesktop ? mobileBarHeight : viewIdx === 1 ? 42 : 0,
                  }}
                  className="overflow-hidden"
                >
                  <div
                    className="mt-2.5 flex h-[34px] items-center justify-around rounded-full px-3 text-[11px] font-semibold text-[var(--ink-2)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    <span style={{ color: 'var(--mood-accent)' }}>{pick('群聊', 'Threads')}</span>
                    <span>{pick('记忆', 'Memory')}</span>
                    <span>{pick('技能', 'Skills')}</span>
                    <span>{pick('节点', 'Host')}</span>
                  </div>
                </motion.div>
              </motion.div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
