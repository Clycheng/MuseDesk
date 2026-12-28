import {
  ArrowUp,
  BrainCircuit,
  Cloud,
  Code2,
  Cpu,
  Laptop,
  Layers,
  Monitor,
  Moon,
  Plug,
  Server,
  Sparkles,
  SquareTerminal,
  Terminal,
} from 'lucide-react';
import { AVATAR_PALETTE, extractAvatarGlyph, resolveAvatarGradIndex } from '@/lib/avatarIdentity';
import { toBackendEngineId, toUIEngineKey } from '@/lib/constants';
import type { Agent, EngineInfo, EngineKey, EngineKind, Host } from '@/types/musedesk';

export function AgentAvatar({
  name,
  grad,
  rawId,
  workspaceName,
  size = 40,
  status,
}: {
  name: string;
  grad?: number;
  rawId?: string;
  workspaceName?: string;
  size?: number;
  status?: Agent['status'];
}) {
  const gradIdx = resolveAvatarGradIndex(rawId || name || 'agent', grad);
  const [c1, c2] = AVATAR_PALETTE[gradIdx];
  const glyph = extractAvatarGlyph(name, workspaceName);
  const fontSize = glyph.length > 1 ? Math.max(9, Math.round(size * 0.33)) : Math.round(size * 0.42);
  return (
    <span className="relative inline-flex shrink-0">
      <span
        data-avatar-shape="circle"
        data-avatar-grad={gradIdx}
        className="inline-flex items-center justify-center rounded-full leading-none font-semibold tracking-tight text-white shadow-sm select-none"
        style={{
          width: size,
          height: size,
          fontSize,
          background: `linear-gradient(145deg, ${c1}, ${c2})`,
        }}
      >
        {glyph}
      </span>
      {status && status !== 'idle' && (
        <span
          className={`absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-[var(--surface-solid)] ${
            status === 'working' ? 'bg-[var(--accent)] animate-pulse' : 'bg-[#ff9500]'
          }`}
        />
      )}
    </span>
  );
}

export function GroupAvatar({
  fallbackName,
  threadId,
  workspaceName,
  size = 40,
}: {
  members?: Agent[];
  fallbackName: string;
  threadId?: string;
  workspaceName?: string;
  size?: number;
}) {
  const seed = threadId || fallbackName || 'group';
  const gradIdx = resolveAvatarGradIndex(`group:${seed}`);
  const [c1, c2] = AVATAR_PALETTE[gradIdx];
  const glyph = extractAvatarGlyph(fallbackName || '群', workspaceName);
  const fontSize = glyph.length > 1 ? Math.max(9, Math.round(size * 0.33)) : Math.round(size * 0.42);
  return (
    <span
      data-avatar-shape="squircle"
      data-avatar-grad={gradIdx}
      className="inline-flex shrink-0 items-center justify-center rounded-[28%] leading-none font-semibold tracking-tight text-white shadow-sm select-none align-middle"
      style={{
        width: size,
        height: size,
        fontSize,
        background: `linear-gradient(145deg, ${c1}, ${c2})`,
      }}
    >
      {glyph}
    </span>
  );
}

export function HostIcon({ kind = 'mac', size = 36 }: { kind?: Host['kind']; size?: number }) {
  const isCloud = kind === 'cloud';
  const Icon = isCloud ? Cloud : kind === 'laptop' ? Laptop : Monitor;
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center shadow-xs ${
        isCloud
          ? 'bg-gradient-to-br from-sky-100 to-blue-200 text-blue-700 dark:from-sky-950 dark:to-blue-900 dark:text-sky-300'
          : 'bg-gradient-to-br from-zinc-50 to-zinc-200 text-zinc-700 dark:from-zinc-700 dark:to-zinc-800 dark:text-zinc-100'
      }`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}
    >
      <Icon size={Math.round(size * 0.52)} strokeWidth={2} />
    </span>
  );
}

function resolveVisualKey(engine: EngineKey, provider?: string): string {
  const p = String(provider || '').trim().toLowerCase();
  if (p) return p;
  return toBackendEngineId(engine);
}

export function EngineLogo({
  engine,
  provider,
  kind,
  size = 'md',
}: {
  engine: EngineKey;
  provider?: string;
  kind?: EngineKind;
  size?: 'sm' | 'md';
}) {
  const key = resolveVisualKey(engine, provider);
  const boxCls = size === 'sm' ? 'h-7 w-7 rounded-lg' : 'h-8 w-8 rounded-xl';
  const iconSize = size === 'sm' ? 14 : 16;

  switch (key) {
    case 'claude':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-xs`}>
          <Sparkles size={iconSize} />
        </span>
      );
    case 'codex':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-zinc-700 to-black text-white shadow-xs`}>
          <Terminal size={iconSize} />
        </span>
      );
    case 'antigravity':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-indigo-400 to-indigo-600 text-white shadow-xs`}>
          <ArrowUp size={iconSize} />
        </span>
      );
    case 'deepseek':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-xs`}>
          <BrainCircuit size={iconSize} />
        </span>
      );
    case 'kimi':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-violet-500 to-purple-700 text-white shadow-xs`}>
          <Moon size={iconSize} />
        </span>
      );
    case 'kimi_cli':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-purple-600 to-indigo-700 text-white shadow-xs`}>
          <Moon size={iconSize} />
        </span>
      );
    case 'gemini_cli':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-blue-500 to-cyan-500 text-white shadow-xs`}>
          <Sparkles size={iconSize} />
        </span>
      );
    case 'aider':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-xs`}>
          <Code2 size={iconSize} />
        </span>
      );
    case 'opencode':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-zinc-700 to-slate-900 text-white shadow-xs`}>
          <Terminal size={iconSize} />
        </span>
      );
    case 'custom_cli':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-teal-500 to-emerald-600 text-white shadow-xs`}>
          <SquareTerminal size={iconSize} />
        </span>
      );
    case 'qwen':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-cyan-500 to-teal-600 text-white shadow-xs`}>
          <Layers size={iconSize} />
        </span>
      );
    case 'openai':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-xs`}>
          <Cpu size={iconSize} />
        </span>
      );
    case 'anthropic':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-orange-500 to-rose-600 text-white shadow-xs`}>
          <Sparkles size={iconSize} />
        </span>
      );
    case 'ollama':
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-slate-600 to-slate-800 text-white shadow-xs`}>
          <Server size={iconSize} />
        </span>
      );
    default:
      if (kind === 'plugin_cli') {
        return (
          <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-teal-500 to-emerald-600 text-white shadow-xs`}>
            <SquareTerminal size={iconSize} />
          </span>
        );
      }
      return (
        <span className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-xs`}>
          <Plug size={iconSize} />
        </span>
      );
  }
}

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

export function EnginePill({ engine, info }: { engine: EngineKey; info?: EngineInfo }) {
  const key = resolveVisualKey(engine, info?.provider);
  const cls = PILL_STYLES[key] || (info?.kind === 'plugin_cli' ? PILL_STYLES.plugin_cli : PILL_STYLES.custom);
  const label = info?.displayName || toUIEngineKey(engine);
  const titleText =
    info?.kind === 'plugin_cli'
      ? `${label} (${info.command || info.version || 'CLI'})`
      : info?.model
        ? `${label} (${info.model})`
        : label;
  return (
    <span
      title={titleText}
      className={`inline-flex max-w-[120px] items-center gap-1 truncate rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}
    >
      <span className="truncate">{label}</span>
    </span>
  );
}
