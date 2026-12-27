import { useEffect, useRef } from 'react';

export interface GenesisParticleCanvasProps {
  active: boolean;
  accentColor: string;
  reducedMotion: boolean;
  isMobile: boolean;
}

export function GenesisParticleCanvas({ active, accentColor, reducedMotion, isMobile }: GenesisParticleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!active || reducedMotion) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const count = isMobile ? 14 : 28;
    let w = canvas.clientWidth || 480;
    let h = canvas.clientHeight || 280;
    const resize = () => {
      w = canvas.clientWidth || 480;
      h = canvas.clientHeight || 280;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const particles = Array.from({ length: count }, (_, i) => ({
      angle: (i / count) * Math.PI * 2 + Math.random() * 0.5,
      dist: 64 + Math.random() * Math.max(w, h) * 0.36,
      speed: 0.25 + Math.random() * 0.4,
      size: 1 + Math.random() * 1.5,
    }));

    let rafId = 0;
    let paused = typeof document !== 'undefined' && document.hidden;
    const step = () => {
      if (paused) return;
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2;
      const cy = Math.min(h * 0.36, 150);
      ctx.fillStyle = accentColor;
      for (const p of particles) {
        p.dist -= p.speed;
        p.angle += 0.0022;
        if (p.dist < 28) { p.dist = Math.max(w, h) * 0.4 + Math.random() * 40; p.angle = Math.random() * Math.PI * 2; }
        ctx.globalAlpha = Math.min(0.65, Math.max(0.08, (p.dist - 28) / 140));
        ctx.beginPath();
        ctx.arc(cx + Math.cos(p.angle) * p.dist, cy + Math.sin(p.angle) * p.dist * 0.72, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(step);
    };

    const onVis = () => {
      paused = document.hidden;
      window.cancelAnimationFrame(rafId);
      if (!paused) rafId = window.requestAnimationFrame(step);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('resize', resize);
    if (!paused) rafId = window.requestAnimationFrame(step);
    return () => { window.cancelAnimationFrame(rafId); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('resize', resize); };
  }, [active, accentColor, reducedMotion, isMobile]);

  if (!active || reducedMotion) return null;
  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full opacity-80" />;
}
