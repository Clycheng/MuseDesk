import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';

export interface RailStop {
  id: string;
  labelZh: string;
  labelEn: string;
}

interface Props {
  stops: RailStop[];
  footerId: string;
}

const TICKS_PER_SPAN = 6;

export function ScrollRulerRail({ stops, footerId }: Props) {
  const { pick } = useT();
  const [state, setState] = useState({ shown: false, at: 0, read: 0, width: 1280 });

  useEffect(() => {
    let raf = 0;

    const compute = () => {
      raf = 0;
      const y = window.scrollY;
      const vh = window.innerHeight || 800;
      const vw = window.innerWidth || 1280;

      const tops = stops.map((s) => {
        const el = document.getElementById(s.id);
        return el ? el.getBoundingClientRect().top + y : Infinity;
      });
      const footerEl = document.getElementById(footerId);
      const footTop = footerEl ? footerEl.getBoundingClientRect().top + y : document.body.scrollHeight;

      const firstTop = tops[0] ?? vh;
      const shown = y > firstTop - vh * 0.42 && y + vh < footTop + 48;

      const last = stops.length - 1;
      const early = vh * 0.12;
      let idx = last;
      while (idx > 0 && y < tops[idx] - early) idx--;

      const nextTop = idx < last ? tops[idx + 1] : footTop;
      const leave = Math.max(nextTop - vh, tops[idx] + 1);
      const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
      const smooth = (v: number) => {
        const t = clamp01(v);
        return t * t * (3 - 2 * t);
      };

      const at =
        idx < last
          ? idx + smooth((y - leave) / Math.max(nextTop - early - leave, 1))
          : idx;
      const read = idx + clamp01((y - tops[idx]) / Math.max(leave - tops[idx], 1));

      setState({ shown, at, read, width: vw });
    };

    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(compute);
    };

    compute();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [stops, footerId]);

  const gap = Math.min(Math.max(state.width * 0.11, 96), 148);
  const originX = state.width / 2 - state.at * gap;
  const totalTicks = (stops.length - 1) * TICKS_PER_SPAN;

  let aheadPath = '';
  let pastPath = '';
  for (let i = 0; i <= totalTicks; i++) {
    const own = i / TICKS_PER_SPAN;
    const x = originX + own * gap;
    const len = (i % TICKS_PER_SPAN === 0 ? 11 : 5) + 5 * Math.exp(-(((own - state.at) / 0.42) ** 2));
    const seg = `M${x.toFixed(1)} 0v${len.toFixed(1)}`;
    if (own <= state.read + 0.015) pastPath += seg;
    else aheadPath += seg;
  }

  const currentIdx = Math.round(state.at);

  const jumpTo = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <nav
      aria-label={pick('页面章节导航', 'Section navigation')}
      className={`md-rail hidden sm:block ${state.shown ? 'shown' : ''}`}
    >
      <div className="md-rail-inner">
        <svg
          className="pointer-events-none absolute inset-x-0 top-0 h-[20px] w-full"
          aria-hidden="true"
        >
          <path d={aheadPath} stroke="color-mix(in srgb, var(--ink) 20%, transparent)" strokeWidth={1.25} fill="none" />
          <path d={pastPath} stroke="var(--mood-accent)" strokeWidth={1.4} fill="none" />
          <path
            d={`M${(state.width / 2).toFixed(1)} 0v17`}
            stroke="var(--mood-accent)"
            strokeWidth={2.2}
            strokeLinecap="round"
            fill="none"
          />
        </svg>

        {stops.map((stop, i) => {
          const leftX = originX + i * gap - 66;
          const isCurrent = i === currentIdx;
          const isNear = Math.abs(i - currentIdx) <= 1;
          return (
            <button
              key={stop.id}
              type="button"
              onClick={() => jumpTo(stop.id)}
              aria-current={isCurrent ? 'true' : undefined}
              className={`md-rail-label ${isNear ? 'near' : ''}`}
              style={{ transform: `translateX(${leftX.toFixed(1)}px)` }}
            >
              {pick(stop.labelZh, stop.labelEn)}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
