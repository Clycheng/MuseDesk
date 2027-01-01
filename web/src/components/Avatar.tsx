import {
  ArrowUp, BrainCircuit, Cloud, Code2, Cpu, Laptop, Layers,
  type LucideIcon, Monitor, Moon, Plug, Server, Sparkles, SquareTerminal, Terminal,
} from 'lucide-react';
import {
  computeAvatarFontSize,
  type EngineLogoIconName,
  resolveEngineLogoSpec,
  resolveEnginePillPresentation,
} from './avatarEngineVisuals';
import { AVATAR_PALETTE, extractAvatarGlyph, resolveAvatarGradIndex } from '@/lib/avatarIdentity';
import type { Agent, EngineInfo, EngineKey, EngineKind, Host } from '@/types/musedesk';

const LOGO_ICONS: Record<EngineLogoIconName, LucideIcon> = {
  sparkles: Sparkles, terminal: Terminal, arrowUp: ArrowUp, brain: BrainCircuit,
  moon: Moon, code: Code2, squareTerminal: SquareTerminal, layers: Layers,
  cpu: Cpu, server: Server, plug: Plug,
};

export function AgentAvatar({
  name, grad, rawId, workspaceName, size = 40, status,
}: {
  name: string; grad?: number; rawId?: string; workspaceName?: string; size?: number; status?: Agent['status'];
}) {
  const gradIdx = resolveAvatarGradIndex(rawId || name || 'agent', grad);
  const [c1, c2] = AVATAR_PALETTE[gradIdx];
  const glyph = extractAvatarGlyph(name, workspaceName);
  const fontSize = computeAvatarFontSize(glyph, size);
  return (
    <span className="relative inline-flex shrink-0">
      <span
        data-avatar-shape="circle"
        data-avatar-grad={gradIdx}
        className="inline-flex items-center justify-center rounded-full leading-none font-semibold tracking-tight text-white shadow-sm select-none"
        style={{ width: size, height: size, fontSize, background: `linear-gradient(145deg, ${c1}, ${c2})` }}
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
  fallbackName, threadId, workspaceName, size = 40,
}: {
  members?: Agent[]; fallbackName: string; threadId?: string; workspaceName?: string; size?: number;
}) {
  const seed = threadId || fallbackName || 'group';
  const gradIdx = resolveAvatarGradIndex(`group:${seed}`);
  const [c1, c2] = AVATAR_PALETTE[gradIdx];
  const glyph = extractAvatarGlyph(fallbackName || '群', workspaceName);
  const fontSize = computeAvatarFontSize(glyph, size);
  return (
    <span
      data-avatar-shape="squircle"
      data-avatar-grad={gradIdx}
      className="inline-flex shrink-0 items-center justify-center rounded-[28%] leading-none font-semibold tracking-tight text-white shadow-sm select-none align-middle"
      style={{ width: size, height: size, fontSize, background: `linear-gradient(145deg, ${c1}, ${c2})` }}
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

export function EngineLogo({
  engine, provider, kind, size = 'md',
}: {
  engine: EngineKey; provider?: string; kind?: EngineKind; size?: 'sm' | 'md';
}) {
  const spec = resolveEngineLogoSpec(engine, provider, kind);
  const Icon = LOGO_ICONS[spec.icon];
  const boxCls = size === 'sm' ? 'h-7 w-7 rounded-lg' : 'h-8 w-8 rounded-xl';
  const iconSize = size === 'sm' ? 14 : 16;
  return (
    <span
      className={`inline-flex ${boxCls} shrink-0 items-center justify-center bg-gradient-to-br ${spec.gradientCls} text-white shadow-xs`}
    >
      <Icon size={iconSize} />
    </span>
  );
}

export function EnginePill({ engine, info }: { engine: EngineKey; info?: EngineInfo }) {
  const { cls, label, titleText } = resolveEnginePillPresentation(engine, info);
  return (
    <span
      title={titleText}
      className={`inline-flex max-w-[120px] items-center gap-1 truncate rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}
    >
      <span className="truncate">{label}</span>
    </span>
  );
}
