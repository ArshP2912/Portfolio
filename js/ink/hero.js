// Connects the fluid to the page: the hero title becomes an ink source (rendered into a mask that
// tracks the real heading), the pointer stirs, the page scroll drags the fluid, and section
// headings release a puff of accent ink as they arrive. Falls back to plain text without WebGL.
import { createInk } from './fluid.js';
import { cssVar, isMobile, reduceMotion } from '../core/ui.js';

const hex = (h) => {
  h = h.trim();
  if (h.startsWith('#') && h.length === 4) h = '#' + [...h.slice(1)].map((c) => c + c).join('');
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export function startInk({ canvas, title, onFrame }) {
  const mobile = isMobile();
  const ink = createInk(canvas, { dyeRes: mobile ? 640 : 1024, simRes: mobile ? 96 : 128 });
  const root = document.documentElement;
  if (!ink) { root.classList.add('ink-off'); return null; }
  root.classList.add('ink-on');
  if (mobile) ink.cfg.pressureIters = 14;
  const still = reduceMotion();

  const theme = () => {
    const light = root.dataset.theme === 'light';
    Object.assign(ink.colors, { bg: hex(cssVar('--bg')), ink: hex(cssVar('--ink-color')), accent: hex(cssVar('--accent')), shade: light ? 0.6 : 1 });
  };
  theme();
  window.addEventListener('themechange', theme);

  /* ---------- Title mask ---------- */
  const mask = document.createElement('canvas');
  const mctx = mask.getContext('2d');
  let maskDirty = true;
  function drawMask() {
    maskDirty = false;
    const w = canvas.width, h = canvas.height;   // full canvas resolution so the drawn letters are crisp
    if (mask.width !== w || mask.height !== h) { mask.width = w; mask.height = h; }
    const r = title.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) { ink.setMask(null); return; }
    const sx = w / innerWidth, sy = h / innerHeight;
    const cs = getComputedStyle(title);
    const fs = parseFloat(cs.fontSize);
    mctx.clearRect(0, 0, w, h);
    mctx.fillStyle = '#fff';
    mctx.textBaseline = 'alphabetic';
    // Measure at CSS size, draw at mask scale (sx and sy are equal up to rounding).
    mctx.font = `${cs.fontStyle} ${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
    const ls = parseFloat(cs.letterSpacing) || 0;
    if ('letterSpacing' in mctx) mctx.letterSpacing = `${ls}px`;
    const asc = mctx.measureText('Hg').fontBoundingBoxAscent ?? fs * 0.8;
    mctx.save();
    mctx.scale(sx, sy);
    for (const word of title.querySelectorAll('[data-w]')) {
      const wr = word.getBoundingClientRect();
      mctx.fillText(word.textContent, wr.left, wr.top + asc);
    }
    mctx.restore();
    ink.setMask(mask);
  }
  const ro = new ResizeObserver(() => { maskDirty = true; });
  ro.observe(title);
  document.fonts?.ready.then(() => { maskDirty = true; });

  /* ---------- Pointer ---------- */
  let last = null;
  const toUv = (x, y) => [x / innerWidth, 1 - y / innerHeight];
  window.addEventListener('pointermove', (e) => {
    if (still) return;
    const p = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (last && p.t - last.t < 100) {
      const dx = p.x - last.x, dy = p.y - last.y;
      const speed = Math.hypot(dx, dy);
      if (speed > 0.5) {
        const [u, v] = toUv(p.x, p.y);
        const amt = Math.min(0.06, speed * 0.0016);
        ink.splat(u, v, (dx / innerWidth) * 5200, (-dy / innerHeight) * 5200, [amt, amt * 0.35, 0], 0.0016);
      }
    }
    last = p;
  }, { passive: true });
  window.addEventListener('pointerdown', (e) => {
    if (still || e.target.closest('a, button, input, textarea, select, .sheet, .drawer')) return;
    const [u, v] = toUv(e.clientX, e.clientY);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      ink.splat(u, v, Math.cos(a) * 900, Math.sin(a) * 900, [0.05, 0.35, 0], 0.0011);
    }
  });

  /* ---------- Scroll coupling and fade ---------- */
  let lastY = scrollY;
  window.addEventListener('scroll', () => {
    const dy = scrollY - lastY; lastY = scrollY;
    maskDirty = true;
    if (!still) {
      const [, sh] = ink.simSize;
      ink.push(0, ((dy * sh) / innerHeight) * 60 * 0.45);   // ink drifts with the page, at half speed
    }
  }, { passive: true });

  /* ---------- Section puffs ---------- */
  function puff(el) {
    if (still) return;
    const r = el.getBoundingClientRect();
    const [u, v] = toUv(r.left - 10, r.top + r.height / 2);
    for (let k = 0; k < 3; k++) ink.splat(u + k * 0.01, v, 420 + k * 220, (Math.random() - 0.3) * 500, [0.02, 0.28, 0], 0.0012);
  }

  /* ---------- Ambient life ---------- */
  let nextAmbient = performance.now() + 1800;
  function ambient(now) {
    if (still || now < nextAmbient || scrollY > innerHeight) return;
    nextAmbient = now + 2600 + Math.random() * 2200;
    const r = title.getBoundingClientRect();
    const x = (r.left + Math.random() * r.width) / innerWidth, y = 1 - (r.top + r.height * (0.2 + Math.random() * 0.6)) / innerHeight;
    const a = Math.random() * Math.PI * 2;
    ink.splat(x, y, Math.cos(a) * 520, Math.sin(a) * 520, [0, 0.12, 0], 0.0018);
  }

  // Opening: draw the title, then sweep a current across it so it blooms.
  let t0 = performance.now(), opened = still;
  function opening(now) {
    if (opened || now - t0 < 450) return;
    opened = true;
    const r = title.getBoundingClientRect();
    const y = 1 - (r.top + r.height * 0.55) / innerHeight;
    for (let k = 0; k <= 8; k++) {
      const x = (r.left + (r.width * k) / 8) / innerWidth;
      ink.splat(x, y + (k % 2 ? 0.02 : -0.02), 140, (k % 2 ? 1 : -1) * 120, k % 3 === 0 ? [0, 0.18, 0] : null, 0.0012);
    }
  }

  /* ---------- Loop ---------- */
  let prev = performance.now(), running = true;
  function frame(now) {
    if (!running) return;
    const dt = Math.min(1 / 30, Math.max(1 / 120, (now - prev) / 1000));
    prev = now;
    if (ink.resize()) maskDirty = true;
    if (maskDirty) drawMask();
    opening(now);
    ambient(now);
    ink.step(dt);
    ink.render();
    onFrame?.(now);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  if (!still) setTimeout(() => { t0 = performance.now(); }, 0);

  return { ink, puff, stop: () => { running = false; } };
}
