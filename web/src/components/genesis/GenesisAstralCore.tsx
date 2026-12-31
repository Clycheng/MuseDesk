import type { CSSProperties } from 'react';
import { motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { APPLE_SPRING } from '@/lib/constants';
import { BEZEL_TICKS, KEYWORD_ORIGINS_DESKTOP, KEYWORD_ORIGINS_MOBILE } from './GenesisStageConstants';
import type { StageAuroraPalette } from './genesisStageHelpers';

export interface GenesisAstralCoreProps {
  phase: string;
  identityLocked: boolean;
  coreName: string;
  coreGrad?: number;
  shockwaveKey: number;
  litTicks: number;
  displayProgress: number;
  palette: StageAuroraPalette;
  intentKeywords: string[];
  stageHeadline: string;
  currentNarrative: string;
  isMobile: boolean;
  reducedMotion: boolean;
}

export function GenesisAstralCore({
  phase,
  identityLocked,
  coreName,
  coreGrad,
  shockwaveKey,
  litTicks,
  displayProgress,
  palette,
  intentKeywords,
  stageHeadline,
  currentNarrative,
  isMobile,
  reducedMotion,
}: GenesisAstralCoreProps) {
  const kwOrigins = isMobile ? KEYWORD_ORIGINS_MOBILE : KEYWORD_ORIGINS_DESKTOP;

  return (
    <>
      {/* Astral Core + 0.2s Local Intent Keyword Stream */}
      <div className="relative flex w-full items-center justify-center py-2">
        {intentKeywords.length > 0 && (
          <div
            data-testid="genesis-keyword-stream"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            {intentKeywords.map((kw, idx) => {
              const slot = kwOrigins[idx % kwOrigins.length];
              return (
                <span
                  key={`${kw}-${idx}`}
                  style={
                    {
                      left: slot.left,
                      top: slot.top,
                      '--kw-x': slot.x,
                      '--kw-y': slot.y,
                      animationDelay: slot.delay,
                    } as CSSProperties
                  }
                  className={`${
                    reducedMotion ? 'opacity-70' : 'genesis-kw-pill'
                  } absolute max-w-[110px] truncate rounded-full border border-white/16 bg-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-[#e2e8f0] backdrop-blur-sm sm:max-w-[140px]`}
                >
                  {kw}
                </span>
              );
            })}
          </div>
        )}

        <div
          data-testid="genesis-astral-core"
          data-phase={phase}
          data-identity-locked={identityLocked ? 'true' : 'false'}
          className="relative flex h-[144px] w-[144px] items-center justify-center sm:h-[188px] sm:w-[188px]"
        >
          {/* One-shot identity morph shockwave */}
          {shockwaveKey > 0 && !reducedMotion && (
            <span
              key={shockwaveKey}
              aria-hidden="true"
              style={{ borderColor: palette.ring }}
              className="genesis-shockwave pointer-events-none absolute h-24 w-24 rounded-full border-2"
            />
          )}

          <svg viewBox="0 0 200 200" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
            {/* 60-Tick Optical Bezel */}
            <g>
              {BEZEL_TICKS.map((t) => {
                const lit = t.idx < litTicks;
                return (
                  <line
                    key={t.idx}
                    x1={t.x1}
                    y1={t.y1}
                    x2={t.x2}
                    y2={t.y2}
                    stroke={lit ? palette.ring : 'var(--gen-tick-idle)'}
                    strokeWidth={t.isMajor ? 2 : 1.25}
                    strokeLinecap="round"
                    style={{
                      opacity: lit ? 0.95 : 0.45,
                      transition: 'opacity 380ms cubic-bezier(0.22, 1, 0.36, 1), stroke 380ms ease',
                    }}
                  />
                );
              })}
            </g>

            {/* Outer Ring (CW 22s) */}
            <g className="genesis-ring-cw">
              <circle
                cx="100"
                cy="100"
                r="70"
                fill="none"
                stroke={palette.ring}
                strokeOpacity="0.28"
                strokeWidth="1.2"
                strokeDasharray="18 10 4 10"
              />
            </g>

            {/* Middle Ring (CCW 11s) */}
            <g className="genesis-ring-mid-ccw">
              <circle
                cx="100"
                cy="100"
                r="58"
                fill="none"
                stroke={palette.blobB}
                strokeOpacity="0.45"
                strokeWidth="1.5"
                strokeDasharray="46 22 14 22"
                strokeLinecap="round"
              />
            </g>

            {/* Inner Comet Orbit (CW 6.5s) */}
            <g className="genesis-ring-comet-cw">
              <circle cx="100" cy="100" r="47" fill="none" stroke={palette.ring} strokeOpacity="0.22" strokeWidth="1" />
              <circle cx="100" cy="53" r="3" fill={palette.ring} />
            </g>
          </svg>

          {/* Center Starlight -> Real Employee Avatar Morph */}
          <div className="relative z-10 flex items-center justify-center">
            {identityLocked ? (
              <motion.div
                initial={reducedMotion ? false : { scale: 0.72, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={reducedMotion ? { duration: 0.1 } : APPLE_SPRING}
                className="rounded-full ring-2 ring-white/25 shadow-[0_0_28px_rgba(96,165,250,0.45)]"
              >
                <AgentAvatar name={coreName} grad={typeof coreGrad === 'number' ? coreGrad : 0} size={isMobile ? 58 : 70} />
              </motion.div>
            ) : (
              <span
                style={{
                  background: `radial-gradient(circle, ${palette.ring}33 0%, rgba(255,255,255,0.06) 70%)`,
                }}
                className="inline-flex h-16 w-16 items-center justify-center rounded-full border border-white/15 text-sky-200 sm:h-18 sm:w-18"
              >
                <Sparkles size={26} />
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Stage Headline + Micro-Narrative + Asymptotic Progress Bar */}
      <h3 className="mt-1 text-[16px] font-bold tracking-tight text-[#f8fafc] sm:text-[18px]">{stageHeadline}</h3>
      <p className="mt-1 min-h-[20px] max-w-[460px] text-xs leading-relaxed text-[#e2e8f0]/80">{currentNarrative}</p>

      <div className="mt-3 flex w-full max-w-[420px] items-center gap-2.5">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/12">
          <div
            style={{
              width: `${displayProgress}%`,
              background: `linear-gradient(90deg, ${palette.blobA}, ${palette.ring})`,
              transition: 'width 420ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="h-full rounded-full"
          />
        </div>
        <span className="w-9 text-right font-mono text-[11px] font-semibold tabular-nums text-[#cbd5e1]">{displayProgress}%</span>
      </div>
    </>
  );
}
