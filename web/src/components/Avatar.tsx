import { Cloud, Laptop, Monitor, Sparkles, Terminal, ArrowUp } from 'lucide-react';
import { ENGINE_HEX, GRADS } from '@/lib/constants';
import type { Agent, EngineKey, Host } from '@/types/musedesk';

export function AgentAvatar({
  name,
  grad = 0,
  size = 40,
  status,
}: {
  name: string;
  grad?: number;
  size?: number;
  status?: Agent['status'];
}) {
  const [c1, c2] = GRADS[grad % GRADS.length];
  return (
    <span className="relative inline-flex shrink-0">
      <span
        className="inline-flex items-center justify-center rounded-full font-semibold text-white shadow-sm select-none"
        style={{
          width: size,
          height: size,
          fontSize: Math.round(size * 0.42),
          background: `linear-gradient(145deg, ${c1}, ${c2})`,
        }}
      >
        {(name || '?').slice(0, 1)}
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

export function GroupAvatar({ members, fallbackName, size = 40 }: { members: Agent[]; fallbackName: string; size?: number }) {
  const pair = members.slice(0, 2);
  if (pair.length === 0) {
    return <AgentAvatar name={fallbackName || '群'} grad={2} size={size} />;
  }
  const inner = Math.round(size * 0.66);
  return (
    <span className="relative inline-block shrink-0 align-middle" style={{ width: size, height: size }}>
      <span className="absolute top-0 left-0">
        <AgentAvatar name={pair[0].name} grad={pair[0].grad} size={inner} />
      </span>
      {pair[1] && (
        <span className="absolute right-0 bottom-0 rounded-full ring-2 ring-[var(--surface-solid)]">
          <AgentAvatar name={pair[1].name} grad={pair[1].grad} size={inner} />
        </span>
      )}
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

export function EngineLogo({ engine }: { engine: EngineKey }) {
  if (engine === 'Claude') {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-xs">
        <Sparkles size={16} />
      </span>
    );
  }
  if (engine === 'Codex') {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-zinc-700 to-black text-white shadow-xs">
        <Terminal size={16} />
      </span>
    );
  }
  return (
    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-400 to-indigo-600 text-white shadow-xs">
      <ArrowUp size={16} />
    </span>
  );
}

export function EnginePill({ engine }: { engine: EngineKey }) {
  const hex = ENGINE_HEX[engine] || '#0071e3';
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={{ color: hex, backgroundColor: `${hex}22` }}
    >
      {engine}
    </span>
  );
}
