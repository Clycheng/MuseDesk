import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2, Sparkles } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { GenesisSlotState } from './GenesisStageConstants';
import { resolveGenesisSlotBorderColor } from './genesisArtifactSlotsHelpers';

export interface GenesisSkillMatrixSlotProps {
  slot2State: GenesisSlotState;
  collapsedMobile: boolean;
  reducedMotion: boolean;
  officialIds: string[];
  customSkill: GenesisSessionView['customSkill'];
  resolveSkillTitle: (id: string) => string;
  pick: (zh: string, en: string) => string;
}

export function GenesisSkillMatrixSlot({
  slot2State, collapsedMobile, reducedMotion, officialIds, customSkill, resolveSkillTitle, pick,
}: GenesisSkillMatrixSlotProps) {
  const [skillPreviewExpanded, setSkillPreviewExpanded] = useState(false);

  return (
    <div
      data-testid="genesis-slot-skills"
      data-state={slot2State}
      style={{ background: 'var(--gen-glass-card)', borderColor: resolveGenesisSlotBorderColor('skills', slot2State) }}
      className={`rounded-2xl border text-left transition-colors duration-300 ${
        collapsedMobile ? 'flex h-9 items-center justify-between px-3' : 'p-3.5'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
          {slot2State === 'done' ? (
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/25 text-emerald-300">
              <Check size={10} strokeWidth={3} />
            </span>
          ) : slot2State === 'active' ? (
            <Loader2 size={12} className={reducedMotion ? 'text-sky-300' : 'animate-spin text-sky-300'} />
          ) : (
            <span className="inline-flex h-2 w-2 rounded-full bg-white/25" />
          )}
          <span>{pick('技能芯片矩阵', 'Skill Matrix')}</span>
        </div>
        {collapsedMobile && <span className="text-[11px] text-[#94a3b8]">{pick('待锻造', 'Pending')}</span>}
      </div>
      {!collapsedMobile && (
        <div className="mt-2 space-y-2 text-[11.5px]">
          {officialIds.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {officialIds.map((id, idx) => (
                <motion.span
                  key={id}
                  initial={reducedMotion ? false : { opacity: 0, scale: 0.86 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={reducedMotion ? { duration: 0 } : { ...APPLE_SPRING, delay: idx * 0.08 }}
                  className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-200 ring-1 ring-sky-400/30"
                >
                  <Sparkles size={10} className="shrink-0" />
                  <span className="max-w-[120px] truncate">{resolveSkillTitle(id)}</span>
                </motion.span>
              ))}
            </div>
          )}
          {customSkill ? (
            <div className="rounded-xl border border-amber-300/25 bg-amber-400/10 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold text-amber-200">★ {customSkill.displayName}</span>
                {customSkill.markdown && (
                  <button type="button" onClick={() => setSkillPreviewExpanded((v) => !v)} className="shrink-0 text-[10.5px] font-semibold text-sky-300 hover:underline">
                    {skillPreviewExpanded ? pick('收起', 'Hide') : pick('大纲', 'Outline')}
                  </button>
                )}
              </div>
              {skillPreviewExpanded && customSkill.markdown && (
                <pre className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap font-sans text-[10.5px] leading-relaxed text-[#e2e8f0]/80">
                  {customSkill.markdown}
                </pre>
              )}
            </div>
          ) : officialIds.length === 0 ? (
            <div className="text-[#94a3b8]">{pick('等待匹配官方技能与专属能力…', 'Matching official & custom skills…')}</div>
          ) : null}
        </div>
      )}
    </div>
  );
}
