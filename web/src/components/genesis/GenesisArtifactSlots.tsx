import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2, ShieldCheck, Sparkles } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { GenesisSlotState } from './GenesisStageConstants';

export interface GenesisArtifactPresetCopy {
  name: string;
  role: string;
  redLines?: string[];
}

export interface GenesisArtifactSlotsProps {
  session?: GenesisSessionView;
  presetCopy: GenesisArtifactPresetCopy | null;
  isSpec: boolean;
  isMobile: boolean;
  reducedMotion: boolean;
  slot1State: GenesisSlotState;
  slot2State: GenesisSlotState;
  slot3State: GenesisSlotState;
  slot3Done: boolean;
  resolveSkillTitle: (id: string) => string;
  pick: (zh: string, en: string) => string;
}

export function GenesisArtifactSlots({
  session,
  presetCopy,
  isSpec,
  isMobile,
  reducedMotion,
  slot1State,
  slot2State,
  slot3State,
  slot3Done,
  resolveSkillTitle,
  pick,
}: GenesisArtifactSlotsProps) {
  const [skillPreviewExpanded, setSkillPreviewExpanded] = useState(false);

  const redLines = session?.identity?.redLines || session?.draft?.redLines || presetCopy?.redLines || [];
  const name = session?.identity?.name || session?.draft?.name || (isSpec ? presetCopy?.name || session?.basePresetName : '');
  const role = session?.identity?.role || session?.draft?.role || (isSpec ? presetCopy?.role : '');

  const officialIds = session?.matchedOfficialSkillIds || session?.draft?.matchedOfficialSkillIds || [];
  const customSkill = session?.customSkill || session?.draft?.customSkill;
  const slot2CollapsedMobile = isMobile && slot2State === 'pending';

  const rehearsal = session?.rehearsal || session?.draft?.rehearsal;
  const slot3CollapsedMobile = isMobile && slot3State === 'pending';

  return (
    <div
      data-testid="genesis-artifact-dock"
      className={`mt-5 grid w-full gap-2.5 ${isSpec ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-3'}`}
    >
      {/* Slot 1: Identity & Rules */}
      <div
        data-testid="genesis-slot-identity"
        data-state={slot1State}
        style={{
          background: 'var(--gen-glass-card)',
          borderColor: slot1State === 'done' ? 'rgba(52, 211, 153, 0.34)' : 'var(--gen-glass-border)',
        }}
        className="rounded-2xl border p-3.5 text-left transition-colors duration-300"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
            {slot1State === 'done' ? (
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/25 text-emerald-300">
                <Check size={10} strokeWidth={3} />
              </span>
            ) : (
              <span className="inline-flex h-2 w-2 rounded-full bg-sky-400" />
            )}
            <span>{isSpec ? pick('已继承基因与资料', 'Base Profile & Files') : pick('身份与红线', 'Identity & Rules')}</span>
          </div>
        </div>
        <div className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-[#e2e8f0]/85">
          {name ? (
            <div className="truncate font-semibold text-[#f8fafc]">
              {name}
              {role ? <span className="font-normal text-[#cbd5e1]"> · {role}</span> : null}
            </div>
          ) : (
            <div className="text-[#94a3b8]">{pick('正在凝聚岗位身份与原则…', 'Shaping role identity & rules…')}</div>
          )}
          {redLines.slice(0, 3).map((line, i) => (
            <div key={i} className="flex items-start gap-1.5">
              <span className="shrink-0 font-mono text-[10.5px] font-bold text-sky-300">0{i + 1}</span>
              <span className="line-clamp-1">{line}</span>
            </div>
          ))}
          {isSpec && session?.files && session.files.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-1">
              {session.files.slice(0, 3).map((f) => (
                <span
                  key={f.fileId}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-[#e2e8f0]"
                >
                  <Check size={10} className="shrink-0 text-emerald-300" />
                  <span className="truncate">{f.fileName}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Slot 2: Skill Matrix */}
      <div
        data-testid="genesis-slot-skills"
        data-state={slot2State}
        style={{
          background: 'var(--gen-glass-card)',
          borderColor: slot2State === 'done' ? 'rgba(56, 189, 248, 0.36)' : 'var(--gen-glass-border)',
        }}
        className={`rounded-2xl border text-left transition-colors duration-300 ${
          slot2CollapsedMobile ? 'flex h-9 items-center justify-between px-3' : 'p-3.5'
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
          {slot2CollapsedMobile && <span className="text-[11px] text-[#94a3b8]">{pick('待锻造', 'Pending')}</span>}
        </div>
        {!slot2CollapsedMobile && (
          <div className="mt-2 space-y-2 text-[11.5px]">
            {officialIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {officialIds.slice(0, 4).map((id, idx) => (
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
                    <button
                      type="button"
                      onClick={() => setSkillPreviewExpanded((v) => !v)}
                      className="shrink-0 text-[10.5px] font-semibold text-sky-300 hover:underline"
                    >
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

      {/* Slot 3: Rehearsal Seal (create mode only) */}
      {!isSpec && (
        <div
          data-testid="genesis-slot-rehearsal"
          data-state={slot3State}
          style={{
            background: 'var(--gen-glass-card)',
            borderColor: slot3State === 'done' ? 'rgba(52, 211, 153, 0.36)' : 'var(--gen-glass-border)',
          }}
          className={`rounded-2xl border text-left transition-colors duration-300 ${
            slot3CollapsedMobile ? 'flex h-9 items-center justify-between px-3' : 'p-3.5'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
              {slot3State === 'done' ? (
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/25 text-emerald-300">
                  <ShieldCheck size={11} />
                </span>
              ) : slot3State === 'active' ? (
                <Loader2 size={12} className={reducedMotion ? 'text-emerald-300' : 'animate-spin text-emerald-300'} />
              ) : (
                <span className="inline-flex h-2 w-2 rounded-full bg-white/25" />
              )}
              <span>{pick('岗前演练封印', 'Rehearsal Seal')}</span>
            </div>
            {slot3CollapsedMobile && <span className="text-[11px] text-[#94a3b8]">{pick('待检验', 'Pending')}</span>}
          </div>
          {!slot3CollapsedMobile && (
            <div className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-[#e2e8f0]/85">
              {rehearsal ? (
                <>
                  <div className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                    <ShieldCheck size={11} />
                    <span>{pick('已通过岗前检验', 'Pre-Hire Check Passed')}</span>
                  </div>
                  {rehearsal.challenge && <div className="line-clamp-1 text-[#cbd5e1]">{rehearsal.challenge}</div>}
                  {rehearsal.reinforcedRule && <div className="line-clamp-2 text-emerald-200/95">{rehearsal.reinforcedRule}</div>}
                </>
              ) : slot3Done ? (
                <div className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                  <ShieldCheck size={11} />
                  <span>{pick('已通过岗前检验', 'Pre-Hire Check Passed')}</span>
                </div>
              ) : (
                <div className="text-[#94a3b8]">{pick('等待实战考题检验与盲区补强…', 'Waiting for pre-hire scenario check…')}</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
