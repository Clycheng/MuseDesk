import { Check, Loader2, ShieldCheck } from 'lucide-react';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { GenesisSlotState } from './GenesisStageConstants';
import { GenesisSkillMatrixSlot } from './GenesisSkillMatrixSlot';
import {
  deriveGenesisArtifactViewModel,
  type GenesisArtifactPresetCopy,
  resolveGenesisSlotBorderColor,
} from './genesisArtifactSlotsHelpers';

export type { GenesisArtifactPresetCopy } from './genesisArtifactSlotsHelpers';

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
  session, presetCopy, isSpec, isMobile, reducedMotion,
  slot1State, slot2State, slot3State, slot3Done, resolveSkillTitle, pick,
}: GenesisArtifactSlotsProps) {
  const vm = deriveGenesisArtifactViewModel({ session, presetCopy, isSpec, isMobile, slot2State, slot3State });

  return (
    <div
      data-testid="genesis-artifact-dock"
      className={`mt-5 grid w-full gap-2.5 ${isSpec ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-3'}`}
    >
      {/* Slot 1: Identity & Rules */}
      <div
        data-testid="genesis-slot-identity"
        data-state={slot1State}
        style={{ background: 'var(--gen-glass-card)', borderColor: resolveGenesisSlotBorderColor('identity', slot1State) }}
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
          {vm.name ? (
            <div className="truncate font-semibold text-[#f8fafc]">
              {vm.name}
              {vm.role ? <span className="font-normal text-[#cbd5e1]"> · {vm.role}</span> : null}
            </div>
          ) : (
            <div className="text-[#94a3b8]">{pick('正在凝聚岗位身份与原则…', 'Shaping role identity & rules…')}</div>
          )}
          {vm.redLines.map((line, i) => (
            <div key={i} className="flex items-start gap-1.5">
              <span className="shrink-0 font-mono text-[10.5px] font-bold text-sky-300">0{i + 1}</span>
              <span className="line-clamp-1">{line}</span>
            </div>
          ))}
          {vm.specFiles.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-1">
              {vm.specFiles.map((f) => (
                <span key={f.fileId} className="inline-flex max-w-full items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-[#e2e8f0]">
                  <Check size={10} className="shrink-0 text-emerald-300" />
                  <span className="truncate">{f.fileName}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Slot 2: Skill Matrix */}
      <GenesisSkillMatrixSlot
        slot2State={slot2State} collapsedMobile={vm.slot2CollapsedMobile} reducedMotion={reducedMotion}
        officialIds={vm.officialIds} customSkill={vm.customSkill} resolveSkillTitle={resolveSkillTitle} pick={pick}
      />

      {/* Slot 3: Rehearsal Seal (create mode only) */}
      {!isSpec && (
        <div
          data-testid="genesis-slot-rehearsal"
          data-state={slot3State}
          style={{ background: 'var(--gen-glass-card)', borderColor: resolveGenesisSlotBorderColor('rehearsal', slot3State) }}
          className={`rounded-2xl border text-left transition-colors duration-300 ${
            vm.slot3CollapsedMobile ? 'flex h-9 items-center justify-between px-3' : 'p-3.5'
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
            {vm.slot3CollapsedMobile && <span className="text-[11px] text-[#94a3b8]">{pick('待检验', 'Pending')}</span>}
          </div>
          {!vm.slot3CollapsedMobile && (
            <div className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-[#e2e8f0]/85">
              {vm.rehearsal ? (
                <>
                  <div className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                    <ShieldCheck size={11} />
                    <span>{pick('已通过岗前检验', 'Pre-Hire Check Passed')}</span>
                  </div>
                  {vm.rehearsal.challenge && <div className="line-clamp-1 text-[#cbd5e1]">{vm.rehearsal.challenge}</div>}
                  {vm.rehearsal.reinforcedRule && <div className="line-clamp-2 text-emerald-200/95">{vm.rehearsal.reinforcedRule}</div>}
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
