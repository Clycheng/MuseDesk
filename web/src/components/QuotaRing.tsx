export function QuotaRing({
  pct,
  color,
  size = 18,
  stroke = 2.6,
  showLabel = false,
}: {
  pct: number;
  color: string;
  size?: number;
  stroke?: number;
  showLabel?: boolean;
}) {
  const safe = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - safe / 100);
  const h = size / 2;

  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block">
        <circle cx={h} cy={h} r={r} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth={stroke} />
        <circle
          cx={h}
          cy={h}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={off}
          transform={`rotate(-90 ${h} ${h})`}
          style={{ transition: 'stroke-dashoffset 0.9s cubic-bezier(0.22,1,0.36,1)' }}
        />
      </svg>
      {showLabel && <span className="absolute text-[11px] font-semibold tabular-nums text-white">{safe}%</span>}
    </span>
  );
}
