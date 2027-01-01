// Lightweight warm-palette confetti burst for the Finale podium.

const COLORS = ['#E63946', '#FFB703', '#2EC4B6', '#B5E48C', '#FF6B35', '#F7EFE4'];

export function launchConfetti(canvas, durationMs = 5000) {
  if (!canvas || typeof window === 'undefined') return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const resize = () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener('resize', resize);

  const pieces = Array.from({ length: 120 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * canvas.height * 0.4,
    w: 7 + Math.random() * 8,
    h: 5 + Math.random() * 6,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    vx: (Math.random() - 0.5) * 3.2,
    vy: 2.4 + Math.random() * 3.6,
    angle: Math.random() * Math.PI * 2,
    spin: (Math.random() - 0.5) * 0.2
  }));

  const start = performance.now();
  let rafId = null;

  const frame = (now) => {
    const elapsed = now - start;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const alpha = elapsed > durationMs - 1000 ? Math.max(0, (durationMs - elapsed) / 1000) : 1;
    ctx.globalAlpha = alpha;

    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.04;
      p.angle += p.spin;
      if (p.y > canvas.height + 30 && elapsed < durationMs - 1400) {
        p.y = -20;
        p.x = Math.random() * canvas.width;
        p.vy = 2.4 + Math.random() * 3;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }

    if (elapsed < durationMs) {
      rafId = requestAnimationFrame(frame);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      window.removeEventListener('resize', resize);
    }
  };

  rafId = requestAnimationFrame(frame);

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    window.removeEventListener('resize', resize);
  };
}
