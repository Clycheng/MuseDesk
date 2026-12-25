import { useMemo } from 'react';

export type OrganicShapeName = 'cookie6' | 'cookie9' | 'cookie12' | 'clover';

/**
 * Generates smooth closed cubic/quadratic scalloped organic paths in a 1000x1000 viewBox,
 * inspired by Material 3 Expressive geometry (scalloped cookies & four-leaf clovers).
 */
function buildScallopedPath(lobes: number, outerR: number, innerR: number, phase = 0): string {
  const cx = 500;
  const cy = 500;
  const steps = lobes * 12;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2 + phase;
    const wave = (Math.cos(lobes * (theta - phase)) + 1) / 2;
    const r = innerR + (outerR - innerR) * Math.pow(wave, 0.85);
    pts.push([cx + r * Math.cos(theta), cy + r * Math.sin(theta)]);
  }
  const cmds: string[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[(i - 1 + pts.length) % pts.length];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const mx1 = (p0[0] + p1[0]) / 2;
    const my1 = (p0[1] + p1[1]) / 2;
    const mx2 = (p1[0] + p2[0]) / 2;
    const my2 = (p1[1] + p2[1]) / 2;
    if (i === 0) {
      cmds.push(`M ${mx1.toFixed(1)} ${my1.toFixed(1)}`);
    }
    cmds.push(`Q ${p1[0].toFixed(1)} ${p1[1].toFixed(1)} ${mx2.toFixed(1)} ${my2.toFixed(1)}`);
  }
  cmds.push('Z');
  return cmds.join(' ');
}

const SHAPE_PARAMS: Record<OrganicShapeName, { lobes: number; outerR: number; innerR: number; phase: number }> = {
  cookie6: { lobes: 6, outerR: 486, innerR: 410, phase: -Math.PI / 6 },
  cookie9: { lobes: 9, outerR: 488, innerR: 432, phase: -Math.PI / 2 },
  cookie12: { lobes: 12, outerR: 492, innerR: 448, phase: 0 },
  clover: { lobes: 4, outerR: 488, innerR: 345, phase: Math.PI / 4 },
};

export function OrganicShape({
  name,
  className = '',
  style,
}: {
  name: OrganicShapeName;
  className?: string;
  style?: React.CSSProperties;
}) {
  const d = useMemo(() => {
    const p = SHAPE_PARAMS[name];
    return buildScallopedPath(p.lobes, p.outerR, p.innerR, p.phase);
  }, [name]);

  return (
    <svg viewBox="0 0 1000 1000" className={className} style={style} aria-hidden="true">
      <path d={d} fill="currentColor" />
    </svg>
  );
}

export function WavyDivider({
  flip = false,
  fill = 'var(--fl-card)',
  className = '',
}: {
  flip?: boolean;
  fill?: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 1440 44"
      preserveAspectRatio="none"
      className={`block h-7 w-full sm:h-10 ${flip ? 'rotate-180' : ''} ${className}`}
      aria-hidden="true"
    >
      <path
        d="M0,22 C120,44 240,0 360,22 C480,44 600,0 720,22 C840,44 960,0 1080,22 C1200,44 1320,0 1440,22 L1440,44 L0,44 Z"
        fill={fill}
      />
    </svg>
  );
}
