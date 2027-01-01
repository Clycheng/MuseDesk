import { ArrowRight, Check, FileText, Layers, RefreshCw, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react';
import { AgentAvatar, EnginePill, GroupAvatar } from '@/components/Avatar';
import { HERO_ENGINE_INFO } from '@/features/landing/landingStageData';
import {
  buildA2aCanvasModel,
  buildAiTeamCanvasModel,
  buildAutomationCanvasModel,
  buildMultiEngineCanvasModel,
  buildSharedContextCanvasModel,
} from './useCasesStageCanvasAData';

export function AiTeamCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const m = buildAiTeamCanvasModel(step, isZh);
  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5">
        <div className="flex items-center gap-2">
          <GroupAvatar fallbackName={m.groupAvatarName} threadId="uc-ai-team" size={28} />
          <span className="text-xs font-bold text-[var(--ink)]">{m.groupTitle}</span>
        </div>
        <span className="rounded-full bg-[#0055E5]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0055E5]">{m.statusBadge}</span>
      </div>
      <div className={`rounded-xl border px-3 py-2 text-xs transition ${step === 0 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : 'border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>
        {m.promptText}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {m.roles.map((r) => (
          <div key={r.rawId} className={`rounded-xl border p-2.5 transition ${step === 1 ? 'border-[#0055E5]/50 bg-[#0055E5]/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}>
            <div className="flex items-center gap-2">
              <AgentAvatar name={r.name} rawId={r.rawId} grad={r.grad} size={24} status={step === 1 ? 'working' : 'idle'} />
              <span className="truncate text-xs font-bold text-[var(--ink)]">{r.name}</span>
            </div>
            <div className="mt-1.5 truncate text-[11px] text-[var(--ink-2)]">{r.task}</div>
            <div className="mt-2"><EnginePill engine={r.engine} info={HERO_ENGINE_INFO[r.engine]} /></div>
          </div>
        ))}
      </div>
      <div className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs transition ${step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 font-semibold text-emerald-800 dark:text-emerald-300' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-3)]'}`}>
        <span className="inline-flex items-center gap-1.5"><Check size={13} />{m.deliverableText}</span>
        <span className="font-mono text-[10.5px]">{m.deliverableFile}</span>
      </div>
    </div>
  );
}

export function AutomationCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const m = buildAutomationCanvasModel(step, isZh);
  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sep)] pb-3">
        {m.nodes.map((node, i) => (
          <div key={node.label} className="flex items-center gap-2">
            <span className={`rounded-full px-3 py-1 text-xs font-semibold transition ${node.active ? 'bg-[#0055E5] text-white' : 'border border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>{node.label}</span>
            {i < m.nodes.length - 1 ? <ArrowRight size={13} className="text-[var(--ink-3)]" /> : null}
          </div>
        ))}
      </div>
      <div className="space-y-2.5 text-xs">
        <div className={`rounded-xl border px-3 py-2.5 transition ${step === 0 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>{m.step0Text}</div>
        <div className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 transition ${step === 1 ? 'border-amber-500/55 bg-amber-500/10 text-amber-800 dark:text-amber-300 font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <RotateCcw size={13} className="shrink-0" /><span>{m.step1Text}</span>
        </div>
        <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <span>{m.step2Text}</span>
          <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${step === 2 ? 'bg-emerald-600 text-white' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}>{m.step2Badge}</span>
        </div>
      </div>
    </div>
  );
}

export function A2aCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const m = buildA2aCanvasModel(step, isZh);
  return (
    <div className="grid h-full grid-cols-1 gap-3 p-4 sm:grid-cols-[0.85fr_1.15fr] sm:p-5">
      <div className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${step === 0 ? 'border-[#0055E5] bg-[#0055E5]/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}>
        <div className="flex items-center gap-2">
          <AgentAvatar name={m.secretaryName} rawId="uc-a2a-sec" grad={2} size={28} status="working" />
          <div>
            <div className="text-xs font-bold text-[var(--ink)]">{m.secretaryName}</div>
            <div className="text-[10.5px] text-[var(--ink-2)]">{m.secretarySub}</div>
          </div>
        </div>
        <div className={`mt-3 rounded-lg px-2.5 py-2 text-[11px] leading-snug ${step === 2 ? 'bg-emerald-500/12 font-semibold text-emerald-800 dark:text-emerald-300' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>{m.summaryText}</div>
      </div>
      <div className="flex flex-col justify-between gap-2">
        {m.groups.map((g, idx) => (
          <div key={g.name} className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${step === 1 && idx === 1 ? 'border-[#0055E5]/60 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink)]'}`}>
            <span className="font-semibold">{g.name}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${g.ok ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'}`}>{g.status}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SharedContextCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const m = buildSharedContextCanvasModel(step, isZh);
  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]"><Layers size={14} className="text-[#0055E5]" /><span>{m.title}</span></div>
        <span className="font-mono text-[11px] text-[var(--ink-3)]">{m.counterText}</span>
      </div>
      <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
        {m.docs.map((doc) => (
          <div key={doc.label} className={`rounded-xl border p-2.5 transition ${step === 0 ? 'border-[#0055E5]/55 bg-[#0055E5]/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}>
            <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--ink)]"><FileText size={12} className="text-[#0055E5]" /><span className="truncate">{doc.label}</span></div>
            <div className="mt-1 text-[10.5px] text-[var(--ink-3)]">{doc.tag}</div>
          </div>
        ))}
      </div>
      <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${step === 1 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
        <span className="inline-flex items-center gap-1.5"><Sparkles size={13} />{m.summaryText}</span>
      </div>
    </div>
  );
}

export function MultiEngineCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const m = buildMultiEngineCanvasModel(step, isZh);
  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5">
        <div className="flex items-center gap-2">
          <AgentAvatar name={m.builderName} rawId="uc-eng-dev" grad={3} size={26} status="working" />
          <span className="text-xs font-bold text-[var(--ink)]">{m.title}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <EnginePill engine={m.primaryEngine} info={HERO_ENGINE_INFO[m.primaryEngine]} />
          <EnginePill engine={m.secondaryEngine} info={HERO_ENGINE_INFO[m.secondaryEngine]} />
        </div>
      </div>
      <div className="space-y-2 text-xs">
        <div className={`rounded-xl border px-3 py-2 transition ${step === 0 ? 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-semibold' : 'border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>
          <div className="flex items-center gap-1.5"><ShieldAlert size={13} /><span>{m.step0Text}</span></div>
        </div>
        <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${step === 1 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <span className="inline-flex items-center gap-1.5"><RefreshCw size={12} />{m.step1Text}</span>
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">{m.step1Badge}</span>
        </div>
        <div className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 transition ${step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 font-semibold text-emerald-800 dark:text-emerald-300' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <Check size={13} /><span>{m.step2Text}</span>
        </div>
      </div>
    </div>
  );
}
