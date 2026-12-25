import { useRef, useState } from 'react';
import { motion, useMotionValueEvent, useScroll, useSpring, useTransform } from 'framer-motion';
import { BookmarkCheck, FileCode2, Layers, RefreshCw, ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n';

export function MemoryStackScene() {
  const { pick } = useT();
  const sectionRef = useRef<HTMLElement>(null);

  const [beat, setBeat] = useState<0 | 1 | 2>(0);
  const [litLayer, setLitLayer] = useState<number>(0);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });
  const smoothP = useSpring(scrollYProgress, { stiffness: 140, damping: 26, restDelta: 0.0005 });

  // Isometric tilt & Z-explosion mirrors FlClash's #interface 3D layer breakdown:
  // 0.00 -> 0.14: flat card
  // 0.14 -> 0.36: tilts into 3D isometric perspective & explodes into L0 / L1 / L2 layers
  // 0.36 -> 0.68: stays exploded while highlighting L0 -> L1 -> L2
  // 0.68 -> 0.84: smoothly collapses back flat for the 78% Safe-Point Handoff beat
  const tilt = useTransform(smoothP, [0.06, 0.30, 0.68, 0.82], [0, 1, 1, 0]);
  const apart = useTransform(smoothP, [0.18, 0.36, 0.66, 0.80], [0, 1, 1, 0]);

  const stackRotateX = useTransform(tilt, [0, 1], [0, 48]);
  const stackRotateZ = useTransform(tilt, [0, 1], [0, -28]);
  const stackScale = useTransform(tilt, [0, 1], [1, 0.84]);

  const zL0 = useTransform(apart, [0, 1], [0, -112]);
  const zL1 = useTransform(apart, [0, 1], [0, 0]);
  const zL2 = useTransform(apart, [0, 1], [0, 112]);

  // Safe-point handoff bar animation during beat 2 (0.76 -> 0.96)
  const handoffProgress = useTransform(smoothP, [0.78, 0.92], [0, 1]);
  const handoffOpacity = useTransform(smoothP, [0.74, 0.82], [0, 1]);
  const contextFill = useTransform(handoffProgress, [0, 0.45, 0.55, 1], ['78%', '78%', '14%', '14%']);

  useMotionValueEvent(smoothP, 'change', (p) => {
    const nextBeat: 0 | 1 | 2 = p < 0.24 ? 0 : p < 0.72 ? 1 : 2;
    setBeat((prev) => (prev === nextBeat ? prev : nextBeat));

    if (p >= 0.24 && p < 0.72) {
      const sub = (p - 0.24) / (0.72 - 0.24);
      const nextLit = Math.min(2, Math.max(0, Math.floor(sub * 3)));
      setLitLayer((prev) => (prev === nextLit ? prev : nextLit));
    } else if (p < 0.24) {
      setLitLayer(0);
    }
  });

  const jumpToBeat = (targetBeat: 0 | 1 | 2, layerIdx?: number) => {
    setBeat(targetBeat);
    if (layerIdx !== undefined) setLitLayer(layerIdx);
    const el = sectionRef.current;
    if (!el || window.innerWidth < 1024) return;
    const totalScrollable = el.offsetHeight - window.innerHeight;
    let targetP = 0.08;
    if (targetBeat === 1) {
      const l = layerIdx ?? 0;
      targetP = 0.34 + l * 0.14;
    } else if (targetBeat === 2) {
      targetP = 0.90;
    }
    const top = el.getBoundingClientRect().top + window.scrollY + totalScrollable * targetP;
    window.scrollTo({ top, behavior: 'smooth' });
  };

  const levels = [
    {
      code: 'L0',
      name: pick('原话与规矩', 'Verbatim & Rules'),
      detail: pick('你的原始要求、必须遵守的约束、项目文档', 'Original prompts, locked rules & project docs'),
    },
    {
      code: 'L1',
      name: pick('结构化记忆', 'Structured Memory'),
      detail: pick('已定方案、踩过的坑、改动过的文件', 'Locked decisions, pitfalls & active file paths'),
    },
    {
      code: 'L2',
      name: pick('最新对话', 'Recent Turns'),
      detail: pick('各引擎记住读到哪一句，只补刚聊过的新内容', 'Per-engine progress carrying only unread turns'),
    },
  ];

  const beats = [
    {
      title: pick('聊久了一压缩，开头定好的规矩容易丢', 'Long chats compact, and early rules slip away'),
      body: pick(
        '命令输出、报错日志和你的核心要求全混在一条记录里，聊久了自动压缩很容易把最早的约定一起压没。',
        'When build logs, raw output, and your hard constraints sit in one flat transcript, compaction quietly wipes out the rules you set at the start.',
      ),
    },
    {
      title: pick('三层分开存，规矩不会被日志冲掉', 'Three separate layers keep rules out of the noise'),
      body: pick(
        'MuseDesk 把原话规矩、已定方案和最新对话分层存放。你可以随时点开右侧抽屉修改，换了引擎也照同一套规矩执行。',
        'MuseDesk separates verbatim rules, structured decisions, and live turns. You can inspect or edit them anytime so every engine stays aligned.',
      ),
    },
    {
      title: pick('不等忘光才补救，78% 提前交棒新会话', 'Hand off at 78% before memory degrades'),
      body: pick(
        '上下文用到 78% 时，系统提前把关键规矩、踩过的坑和当前进度打包好，带进全新的窗口继续干活。',
        'At 78% window usage, MuseDesk packs your locked rules, pitfalls, and current step into a fresh window and keeps shipping.',
      ),
    },
  ];

  return (
    <section
      id="memory"
      ref={sectionRef}
      data-mood="blue"
      data-chapter="memory"
      className="md-scene-memory relative"
    >
      <div className="md-pin">
        <div className="mx-auto w-full max-w-[1180px] px-5 py-16 sm:px-6 lg:py-0">
          <div className="grid items-center gap-12 lg:grid-cols-[0.86fr_1.14fr] lg:gap-14">
            {/* Left Column: Scroll-Synced 3-Beat Narrative + Interactive Level Pills */}
            <div>
              <span
                className="inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
                style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
              >
                {pick('三层工作记忆 · 防失忆', 'Three-Layer Memory · Anti-Amnesia')}
              </span>
              <h2 className="mt-4 text-[clamp(30px,3.5vw,46px)] leading-[1.14] font-extrabold tracking-[-0.035em] text-[var(--ink)]">
                {pick('日志归日志去压缩，', 'Logs compact away,')}
                <br />
                {pick('规矩归规矩留手边。', 'your rules stay pinned.')}
              </h2>

              {/* 3 Story Beats */}
              <div className="md-views mt-6">
                {beats.map((b, i) => {
                  const on = beat === i;
                  return (
                    <div key={b.title} className={`md-view ${on ? 'on' : ''}`}>
                      <h3>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => jumpToBeat(i as 0 | 1 | 2)}
                          className="md-view-btn text-[clamp(18px,1.65vw,24px)]"
                        >
                          {b.title}
                        </button>
                      </h3>
                      <div className="md-view-body">
                        <p>{b.body}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Connected Level Pills (L0 / L1 / L2) */}
              <div className="mt-6 grid grid-cols-3 gap-2">
                {levels.map((lv, i) => {
                  const on = beat === 1 && litLayer === i;
                  return (
                    <button
                      key={lv.code}
                      type="button"
                      onClick={() => jumpToBeat(1, i)}
                      className="rounded-2xl p-3.5 text-left transition-all duration-300"
                      style={{
                        background: on ? 'var(--mood-accent)' : 'var(--mood-surface)',
                        color: on ? '#ffffff' : 'var(--ink)',
                        boxShadow: on
                          ? '0 16px 32px -14px color-mix(in srgb, var(--mood-accent) 60%, transparent)'
                          : '0 6px 20px -12px rgba(15,23,42,0.14)',
                      }}
                    >
                      <div className={`text-[11px] font-bold tracking-wide ${on ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>
                        {lv.code}
                      </div>
                      <div className="mt-0.5 text-[14px] font-bold">{lv.name}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Stage: 3D Isometric Exploded Memory Stack + Safe-Point Handoff Overlay */}
            <div className="md-iso-stage flex flex-col items-center justify-center py-6">
              {/* Desktop 3D Isometric Exploded Planes */}
              <div className="hidden w-full flex-col items-center lg:flex">
                <motion.div
                  style={{
                    rotateX: stackRotateX,
                    rotateZ: stackRotateZ,
                    scale: stackScale,
                  }}
                  className="md-iso-stack"
                >
                  {/* Plane L0 (Bottom): Verbatim & Rules */}
                  <motion.div
                    style={{
                      z: zL0,
                      background: 'var(--mood-block)',
                      border: '1px solid color-mix(in srgb, var(--ink) 10%, transparent)',
                    }}
                    className={`md-iso-plane flex flex-col justify-between p-6 ${beat === 1 && litLayer === 0 ? 'lit' : ''}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-bold" style={{ background: 'var(--mood-surface)', color: 'var(--mood-accent)' }}>
                        <ShieldCheck size={13} /> L0 · {pick('原话与必须遵守', 'Rules & Verbatim')}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--ink-2)]">PINNED</span>
                    </div>
                    <div className="space-y-2 text-[12.5px] text-[var(--ink)]">
                      <div className="rounded-xl px-3 py-2" style={{ background: 'var(--mood-surface)' }}>
                        {pick('• 所有数据库改动必须先在测试库跑通再动生产', '• Run and verify all schema migrations on test DB first')}
                      </div>
                      <div className="rounded-xl px-3 py-2" style={{ background: 'var(--mood-surface)' }}>
                        {pick('• 涉及迁移脚本或生产发布前必须人工确认', '• Require approval before running migrations or deploys')}
                      </div>
                    </div>
                  </motion.div>

                  {/* Plane L1 (Middle): Structured Working Memory */}
                  <motion.div
                    style={{
                      z: zL1,
                      background: 'var(--mood-surface)',
                      border: '1px solid color-mix(in srgb, var(--ink) 9%, transparent)',
                    }}
                    className={`md-iso-plane flex flex-col justify-between p-6 shadow-lg ${beat === 1 && litLayer === 1 ? 'lit' : ''}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-bold" style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}>
                        <BookmarkCheck size={13} /> L1 · {pick('结构化工作记忆', 'Structured Working Memory')}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--ink-2)]">EDITABLE</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 text-[12px]">
                      <div className="rounded-xl p-3" style={{ background: 'var(--mood-block)' }}>
                        <div className="font-bold text-[var(--ink)]">{pick('已定方案', 'Decisions')}</div>
                        <div className="mt-1 text-[var(--ink-2)]">{pick('改用 overflow-x: clip 保障 sticky', 'Use overflow-x: clip for sticky')}</div>
                      </div>
                      <div className="rounded-xl p-3" style={{ background: 'var(--mood-block)' }}>
                        <div className="font-bold text-[var(--ink)]">{pick('相关文件', 'Hot Files')}</div>
                        <div className="mt-1 truncate font-mono text-[11px] text-[var(--ink-2)]">orchestrator.go</div>
                      </div>
                    </div>
                  </motion.div>

                  {/* Plane L2 (Top): Delta Context & Live Health */}
                  <motion.div
                    style={{
                      z: zL2,
                      background: 'color-mix(in srgb, var(--mood-surface) 92%, var(--mood-accent-soft))',
                      border: '1px solid color-mix(in srgb, var(--mood-accent) 26%, transparent)',
                    }}
                    className={`md-iso-plane flex flex-col justify-between p-6 shadow-xl backdrop-blur-md ${beat === 1 && litLayer === 2 ? 'lit' : ''}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-bold text-white" style={{ background: 'var(--mood-accent)' }}>
                        <Layers size={13} /> L2 · {pick('只补最新对话', 'Unread Turns Only')}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        <FileCode2 size={12} /> +3 turns
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-[12.5px] font-semibold text-[var(--ink)]">
                        <span>{pick('上下文窗口健康度', 'Context Window Health')}</span>
                        <span className="font-mono text-[12px]" style={{ color: 'var(--mood-accent)' }}>
                          {beat === 2 ? pick('78% → 14% 已交接', '78% → 14% Handed off') : '54% · Healthy'}
                        </span>
                      </div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-black/8 dark:bg-white/12">
                        <motion.div
                          style={{
                            width: beat === 2 ? contextFill : '54%',
                            background: beat === 2 ? '#16a34a' : 'var(--mood-accent)',
                          }}
                          className="h-full rounded-full transition-colors duration-300"
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11.5px] text-[var(--ink-2)]">
                        <span>Claude: seq #122</span>
                        <span>Codex: seq #122</span>
                        <span>Antigravity: seq #122</span>
                      </div>
                    </div>
                  </motion.div>
                </motion.div>

                {/* Safe-Point Handoff Status Callout (Beat 2) */}
                <motion.div
                  style={{ opacity: handoffOpacity }}
                  className="mt-8 inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-[13px] font-semibold shadow-sm"
                  aria-live="polite"
                >
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/14 px-3.5 py-1.5 text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-300"
                  >
                    <RefreshCw size={13} />
                    {pick('78% 安全点已触发 · 关键规则与文件已载入新会话', '78% safe-point triggered · Rules & files carried into fresh session')}
                  </span>
                </motion.div>
              </div>

              {/* Mobile / Tablet Clean Layered Stack Cards */}
              <div className="w-full space-y-3 lg:hidden">
                {levels.map((lv, i) => {
                  const on = litLayer === i;
                  return (
                    <div
                      key={lv.code}
                      onClick={() => {
                        setBeat(1);
                        setLitLayer(i);
                      }}
                      className="rounded-2xl p-4 transition"
                      style={{
                        background: 'var(--mood-surface)',
                        boxShadow: on ? '0 0 0 2px var(--mood-accent)' : '0 8px 24px -16px rgba(15,23,42,0.16)',
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                          style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                        >
                          {lv.code} · {lv.name}
                        </span>
                      </div>
                      <p className="mt-2 text-[14px] text-[var(--ink-2)]">{lv.detail}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
