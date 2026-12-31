import { motion } from 'framer-motion';
import { MessageCircle, Sparkles } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { GenesisHeroViewModel } from './genesisHeroCardHelpers';

export interface GenesisHeroCardDetailsProps {
  vm: Pick<
    GenesisHeroViewModel,
    'gradA' | 'redLines' | 'displayName' | 'displayRole' | 'displayGreeting' | 'showSkillsBar'
  >;
  reducedMotion: boolean;
  customSkillDisplayName?: string;
  finalOfficialIds: string[];
  resolveSkillTitle: (id: string) => string;
}

export function GenesisHeroCardDetails({
  vm,
  reducedMotion,
  customSkillDisplayName,
  finalOfficialIds,
  resolveSkillTitle,
}: GenesisHeroCardDetailsProps) {
  const { pick } = useT();
  const { gradA, redLines, displayName, displayRole, displayGreeting, showSkillsBar } = vm;

  return (
    <>
      {/* Middle 2-Column Section: Core Working Rules + First Greeting Bubble */}
      <div className="relative z-10 mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div
          style={{ background: 'var(--gen-glass-card)', borderColor: 'var(--gen-glass-border)' }}
          className="rounded-2xl border p-3.5"
        >
          <div className="text-[11.5px] font-bold tracking-wide text-[#cbd5e1]">
            {pick('核心工作红线', 'Core Working Rules')}
          </div>
          <div className="mt-2.5 space-y-2">
            {redLines.map((rule, idx) => (
              <motion.div
                key={idx}
                initial={reducedMotion ? false : { opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={reducedMotion ? { duration: 0 } : { ...APPLE_SPRING, delay: 0.14 + idx * 0.06 }}
                className="flex items-start gap-2 text-xs leading-relaxed text-[#f8fafc]"
              >
                <span style={{ color: gradA }} className="shrink-0 font-mono text-[11px] font-bold">
                  0{idx + 1}
                </span>
                <span>{rule}</span>
              </motion.div>
            ))}
          </div>
        </div>

        <div
          style={{ background: 'var(--gen-glass-card)', borderColor: 'var(--gen-glass-border)' }}
          className="flex flex-col rounded-2xl border p-3.5"
        >
          <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-wide text-[#cbd5e1]">
            <MessageCircle size={12} style={{ color: gradA }} aria-hidden="true" />
            <span>{pick('首句报到台词', 'First Greeting')}</span>
          </div>
          <div className="mt-2.5 flex-1 rounded-2xl rounded-tl-sm border border-white/12 bg-white/10 px-3.5 py-2.5 text-xs leading-relaxed text-[#f8fafc]">
            {displayGreeting ||
              pick(
                `你好，我是${displayName}，负责${displayRole}。把任务直接发给我。`,
                `Hi, I'm ${displayName}, your ${displayRole}. Send over your first task whenever you're ready.`,
              )}
          </div>
        </div>
      </div>

      {/* Bottom Equipped Skills Bar */}
      {showSkillsBar && (
        <div className="relative z-10 mt-4 flex flex-wrap items-center gap-1.5 border-t border-white/12 pt-3.5">
          <span className="mr-1 text-[11.5px] font-semibold text-[#cbd5e1]">
            {pick('已装配能力', 'Equipped Skills')}
          </span>
          {customSkillDisplayName && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-amber-400/18 px-2.5 py-1 text-[11px] font-semibold text-amber-200">
              <span>★ {customSkillDisplayName}</span>
              <span className="opacity-80">· {pick('专属零脚本', 'Text Only')}</span>
            </span>
          )}
          {finalOfficialIds.map((id) => (
            <span
              key={id}
              className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-[#f8fafc]"
            >
              <Sparkles size={10} style={{ color: gradA }} aria-hidden="true" />
              <span>{resolveSkillTitle(id)}</span>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
