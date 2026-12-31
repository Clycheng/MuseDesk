import { useRef } from 'react';
import { motion } from 'framer-motion';
import { Sparkles, X } from 'lucide-react';
import { GRADS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { GenesisDraft } from '@/types/musedesk';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import { GenesisHeroCardDetails } from './GenesisHeroCardDetails';
import { computeHeroCardTilt, deriveGenesisHeroViewModel } from './genesisHeroCardHelpers';

export interface GenesisHeroRevealCardProps {
  draft: GenesisDraft;
  finalName: string;
  finalRole: string;
  finalSummary: string;
  finalGrad: number;
  finalOfficialIds: string[];
  finalIncludeCustomSkill: boolean;
  elapsedSec: number;
  reducedMotion: boolean;
  onChangeGrad: (grad: number) => void;
  onClose?: () => void;
  resolveSkillTitle: (id: string) => string;
}

export function GenesisHeroRevealCard(props: GenesisHeroRevealCardProps) {
  const { draft, finalOfficialIds, finalIncludeCustomSkill, reducedMotion, onChangeGrad, onClose, resolveSkillTitle } = props;
  const { pick } = useT();
  const cardRef = useRef<HTMLDivElement>(null);
  const vm = deriveGenesisHeroViewModel(props);
  const { safeGradIdx, gradA, gradB, displayName, displayRole, displaySummary, displaySec, strengths } = vm;

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reducedMotion || e.pointerType !== 'mouse') return;
    const el = cardRef.current;
    if (!el) return;
    const tilt = computeHeroCardTilt(e.clientX, e.clientY, el.getBoundingClientRect());
    if (!tilt) return;
    el.style.setProperty('--tilt-x', `${tilt.tiltX.toFixed(2)}deg`);
    el.style.setProperty('--tilt-y', `${tilt.tiltY.toFixed(2)}deg`);
    el.style.setProperty('--glare-x', `${tilt.glareX}%`);
    el.style.setProperty('--glare-y', `${tilt.glareY}%`);
    el.style.setProperty('--glare-opacity', '0.14');
  };

  const handlePointerLeave = () => {
    const el = cardRef.current;
    if (!el) return;
    el.style.setProperty('--tilt-x', '0deg');
    el.style.setProperty('--tilt-y', '0deg');
    el.style.setProperty('--glare-opacity', '0');
  };

  return (
    <motion.div
      ref={cardRef}
      data-testid="genesis-hero-card"
      data-grad-index={safeGradIdx}
      initial={reducedMotion ? false : { opacity: 0, scale: 0.96, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={reducedMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 320, damping: 28 }}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="genesis-theater genesis-hero-tilt relative overflow-hidden rounded-[26px] p-4 sm:p-6"
    >
      {/* Dynamic Employee-Bound Aurora Glow */}
      <div
        aria-hidden="true"
        style={{ backgroundColor: gradA, transition: 'background-color 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        className="pointer-events-none absolute -top-24 -left-16 h-60 w-60 rounded-full opacity-28 blur-[72px]"
      />
      <div
        aria-hidden="true"
        style={{ backgroundColor: gradB, transition: 'background-color 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        className="pointer-events-none absolute -right-16 -bottom-24 h-64 w-64 rounded-full opacity-24 blur-[78px]"
      />

      {/* Specular Pointer Glare (desktop fine pointer only) */}
      <div
        aria-hidden="true"
        style={{
          background: 'radial-gradient(circle at var(--glare-x, 50%) var(--glare-y, 50%), rgba(255,255,255,0.65), transparent 58%)',
          opacity: 'var(--glare-opacity, 0)',
          transition: 'opacity 320ms ease',
        }}
        className="pointer-events-none absolute inset-0"
      />

      {/* One-shot 680ms Holographic Foil Sweep */}
      {!reducedMotion && (
        <div
          aria-hidden="true"
          className="genesis-card-sweep pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent"
        />
      )}

      {/* Top Ribbon: Custom AI Employee Badge + Close */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-white/14 bg-white/8 px-3 py-1 text-[11px] font-semibold text-[#e2e8f0]">
          <Sparkles size={12} style={{ color: gradA }} className="shrink-0" aria-hidden="true" />
          <span className="truncate">
            {pick(`专属 AI 员工 · 本机创生完成（${displaySec}s）`, `Custom AI Employee · Crafted Locally (${displaySec}s)`)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={pick('关闭', 'Close')}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-[#e2e8f0] transition hover:bg-white/18 hover:text-white"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Identity Row + Single Responsive 6-Color Picker */}
      <div className="relative z-10 mt-4 flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:items-start sm:text-left">
          <div className="shrink-0 rounded-full ring-2 ring-white/20 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.55)]">
            <AgentAvatar name={displayName} grad={safeGradIdx} size={64} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <h2 className="truncate text-[20px] font-bold tracking-tight text-[#f8fafc] sm:text-[22px]">{displayName}</h2>
              <AIBadge active />
            </div>
            <div className="mt-0.5 text-xs font-medium text-[#cbd5e1]">{displayRole}</div>
            {displaySummary && (
              <p className="mt-1.5 max-w-[540px] text-[13px] leading-relaxed text-[#e2e8f0]/90">{displaySummary}</p>
            )}
            {strengths.length > 0 && (
              <div className="mt-2.5 flex flex-wrap justify-center gap-1.5 sm:justify-start">
                {strengths.map((st, idx) => (
                  <span
                    key={idx}
                    className="rounded-full border border-white/14 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-[#f8fafc]"
                  >
                    {st}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 6-Color Real-Time Skin Picker (>= 28px touch targets) */}
        <div
          data-testid="genesis-grad-picker"
          role="group"
          aria-label={pick('切换名片色系', 'Switch card theme color')}
          className="flex shrink-0 items-center justify-center gap-1 self-center rounded-full border border-white/14 bg-black/30 px-2 py-1 sm:self-start"
        >
          {GRADS.map(([c0, c1], idx) => {
            const active = safeGradIdx === idx;
            return (
              <button
                key={idx}
                type="button"
                aria-label={pick(`切换色系 ${idx + 1}`, `Theme color ${idx + 1}`)}
                aria-pressed={active}
                data-grad-option={idx}
                onClick={() => onChangeGrad(idx)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <span
                  style={{ background: `linear-gradient(135deg, ${c0}, ${c1})` }}
                  className={`h-4 w-4 rounded-full transition ${active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#090d1a]' : 'opacity-80'}`}
                />
              </button>
            );
          })}
        </div>
      </div>

      <GenesisHeroCardDetails
        vm={vm}
        reducedMotion={reducedMotion}
        customSkillDisplayName={draft.customSkill && finalIncludeCustomSkill ? draft.customSkill.displayName : undefined}
        finalOfficialIds={finalOfficialIds}
        resolveSkillTitle={resolveSkillTitle}
      />
    </motion.div>
  );
}
