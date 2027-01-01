import { toBackendEngineId, toUIEngineKey } from '@/lib/constants';
import type { EngineInfo, EngineKey, EngineKind } from '@/types/musedesk';

export type EngineLogoIconName =
  | 'sparkles'
  | 'terminal'
  | 'arrowUp'
  | 'brain'
  | 'moon'
  | 'code'
  | 'squareTerminal'
  | 'layers'
  | 'cpu'
  | 'server'
  | 'plug';

export interface EngineLogoSpec {
  gradientCls: string;
  icon: EngineLogoIconName;
}

export interface EnginePillPresentation {
  cls: string;
  label: string;
  titleText: string;
}

const ENGINE_LOGO_SPECS: Record<string, EngineLogoSpec> = {
  claude: { gradientCls: 'from-amber-400 to-orange-500', icon: 'sparkles' },
  codex: { gradientCls: 'from-zinc-700 to-black', icon: 'terminal' },
  antigravity: { gradientCls: 'from-indigo-400 to-indigo-600', icon: 'arrowUp' },
  deepseek: { gradientCls: 'from-blue-500 to-blue-700', icon: 'brain' },
  kimi: { gradientCls: 'from-violet-500 to-purple-700', icon: 'moon' },
  kimi_cli: { gradientCls: 'from-purple-600 to-indigo-700', icon: 'moon' },
  gemini_cli: { gradientCls: 'from-blue-500 to-cyan-500', icon: 'sparkles' },
  aider: { gradientCls: 'from-emerald-600 to-teal-700', icon: 'code' },
  opencode: { gradientCls: 'from-zinc-700 to-slate-900', icon: 'terminal' },
  custom_cli: { gradientCls: 'from-teal-500 to-emerald-600', icon: 'squareTerminal' },
  qwen: { gradientCls: 'from-cyan-500 to-teal-600', icon: 'layers' },
  openai: { gradientCls: 'from-emerald-500 to-teal-600', icon: 'cpu' },
  anthropic: { gradientCls: 'from-orange-500 to-rose-600', icon: 'sparkles' },
  ollama: { gradientCls: 'from-slate-600 to-slate-800', icon: 'server' },
};

const PLUGIN_CLI_LOGO_SPEC: EngineLogoSpec = {
  gradientCls: 'from-teal-500 to-emerald-600',
  icon: 'squareTerminal',
};

const DEFAULT_LOGO_SPEC: EngineLogoSpec = {
  gradientCls: 'from-sky-500 to-blue-600',
  icon: 'plug',
};

const PILL_STYLES: Record<string, string> = {
  claude: 'bg-amber-500/14 text-[#b45309] dark:bg-amber-500/20 dark:text-[#fbbf24]',
  codex: 'bg-emerald-500/14 text-[#047857] dark:bg-emerald-500/20 dark:text-[#34d399]',
  antigravity: 'bg-indigo-500/14 text-[#4338ca] dark:bg-indigo-500/20 dark:text-[#a5b4fc]',
  deepseek: 'bg-blue-500/12 text-[#1d4ed8] dark:bg-blue-500/20 dark:text-[#93c5fd]',
  kimi: 'bg-violet-500/12 text-[#6d28d9] dark:bg-violet-500/20 dark:text-[#c4b5fd]',
  kimi_cli: 'bg-purple-500/12 text-[#6d28d9] dark:bg-purple-500/20 dark:text-[#d8b4fe]',
  gemini_cli: 'bg-sky-500/14 text-[#0369a1] dark:bg-sky-500/20 dark:text-[#7dd3fc]',
  aider: 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]',
  opencode: 'bg-slate-500/14 text-[#334155] dark:bg-slate-400/20 dark:text-[#e2e8f0]',
  custom_cli: 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]',
  plugin_cli: 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]',
  qwen: 'bg-cyan-500/14 text-[#0e7490] dark:bg-cyan-500/20 dark:text-[#67e8f9]',
  openai: 'bg-emerald-500/12 text-[#047857] dark:bg-emerald-500/20 dark:text-[#6ee7b7]',
  anthropic: 'bg-orange-500/14 text-[#c2410c] dark:bg-orange-500/20 dark:text-[#fdba74]',
  ollama: 'bg-slate-500/14 text-[#334155] dark:bg-slate-400/20 dark:text-[#e2e8f0]',
  custom: 'bg-sky-500/14 text-[#0369a1] dark:bg-sky-500/20 dark:text-[#7dd3fc]',
};

export function computeAvatarFontSize(glyph: string, size: number): number {
  return glyph.length > 1 ? Math.max(9, Math.round(size * 0.33)) : Math.round(size * 0.42);
}

export function resolveEngineVisualKey(engine: EngineKey, provider?: string): string {
  const normalizedProvider = String(provider || '').trim().toLowerCase();
  if (normalizedProvider) return normalizedProvider;
  return toBackendEngineId(engine);
}

export function resolveEngineLogoSpec(engine: EngineKey, provider?: string, kind?: EngineKind): EngineLogoSpec {
  const key = resolveEngineVisualKey(engine, provider);
  return ENGINE_LOGO_SPECS[key] || (kind === 'plugin_cli' ? PLUGIN_CLI_LOGO_SPEC : DEFAULT_LOGO_SPEC);
}

export function resolveEnginePillPresentation(engine: EngineKey, info?: EngineInfo): EnginePillPresentation {
  const key = resolveEngineVisualKey(engine, info?.provider);
  const cls = PILL_STYLES[key] || (info?.kind === 'plugin_cli' ? PILL_STYLES.plugin_cli : PILL_STYLES.custom);
  const label = info?.displayName || toUIEngineKey(engine);
  const titleText =
    info?.kind === 'plugin_cli'
      ? `${label} (${info.command || info.version || 'CLI'})`
      : info?.model
        ? `${label} (${info.model})`
        : label;
  return { cls, label, titleText };
}
