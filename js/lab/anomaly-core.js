// Anomaly Lab engine: synthetic MRO repair stream + CUSUM, EWMA, rolling p75/p90 and an Isolation Forest.
import { mulberry32 } from './rng.js';

/* ---------- Statistics ---------- */
export const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
export const std = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)) || 1; };
export function percentile(a, p) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/* ---------- CUSUM (one-sided, upper) ---------- */
export class Cusum {
  constructor(mu, sigma, k = 0.5, h = 5) { this.mu = mu; this.s = sigma; this.k = k * sigma; this.h = h * sigma; this.S = 0; }
  update(x) { this.S = Math.max(0, this.S + (x - this.mu - this.k)); const alarm = this.S > this.h; if (alarm) this.S = 0; return { stat: this.S, alarm, limit: this.h }; }
}

/* ---------- EWMA ---------- */
export class Ewma {
  constructor(mu, sigma, lambda = 0.2, L = 3) { this.mu = mu; this.l = lambda; this.z = mu; this.ucl = mu + L * sigma * Math.sqrt(lambda / (2 - lambda)); }
  update(x) { this.z = this.l * x + (1 - this.l) * this.z; return { z: this.z, alarm: this.z > this.ucl, ucl: this.ucl }; }
}

/* ---------- Isolation Forest (Liu, Ting & Zhou 2008) ---------- */
const cFactor = (n) => (n <= 1 ? 0 : 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n);
export class IsolationForest {
  constructor({ trees = 100, sample = 128, seed = 1 } = {}) { this.T = trees; this.psi = sample; this.rnd = mulberry32(seed); this.forest = []; }
  fit(X) {
    const n = Math.min(this.psi, X.length);
    this.c = cFactor(n);
    const maxDepth = Math.ceil(Math.log2(n));
    this.forest = [];
    for (let t = 0; t < this.T; t++) {
      const sample = Array.from({ length: n }, () => X[this.rnd.int(X.length)]);
      this.forest.push(this.build(sample, 0, maxDepth));
    }
    return this;
  }
  build(X, depth, maxDepth) {
    if (depth >= maxDepth || X.length <= 1) return { size: X.length };
    const d = X[0].length;
    // pick a feature with spread
    for (let tries = 0; tries < 8; tries++) {
      const f = this.rnd.int(d);
      let lo = Infinity, hi = -Infinity;
      for (const x of X) { if (x[f] < lo) lo = x[f]; if (x[f] > hi) hi = x[f]; }
      if (hi > lo) {
        const split = lo + this.rnd() * (hi - lo);
        const L = [], R = [];
        for (const x of X) (x[f] < split ? L : R).push(x);
        return { f, split, l: this.build(L, depth + 1, maxDepth), r: this.build(R, depth + 1, maxDepth) };
      }
    }
    return { size: X.length };
  }
  pathLength(x, node, depth = 0) {
    if (node.size != null) return depth + cFactor(node.size);
    return this.pathLength(x, x[node.f] < node.split ? node.l : node.r, depth + 1);
  }
  score(x) {
    const h = this.forest.reduce((s, t) => s + this.pathLength(x, t), 0) / this.forest.length;
    return Math.pow(2, -h / this.c);
  }
}

/* ---------- Synthetic MRO stream ---------- */
export const SERIES = [
  { key: 'bearing', name: 'Bearing wear findings', base: 9 },
  { key: 'seal', name: 'Seal leak findings', base: 6 },
  { key: 'blade', name: 'Blade erosion findings', base: 4 },
];
export const FEATURES = ['bearing', 'seal', 'blade', 'repair hours / unit', 'log mentions "vibration"'];

export function createStream(seed = 3) {
  const r = mulberry32(seed);
  const pois = (lam) => { let L = Math.exp(-lam), k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; };
  const fault = { kind: null, series: 'bearing', start: 0, amount: 0 };
  let t = 0;
  return {
    fault,
    inject(kind, series = 'bearing') { Object.assign(fault, { kind, series, start: t, amount: 0 }); },
    clear() { fault.kind = null; },
    next() {
      t++;
      const week = 1 + 0.12 * Math.sin((2 * Math.PI * t) / 7);
      const row = {};
      for (const s of SERIES) {
        let lam = s.base * week;
        if (fault.kind && fault.series === s.key) {
          const age = t - fault.start;
          if (fault.kind === 'shift') lam *= 1.55;
          if (fault.kind === 'drift') lam *= 1 + Math.min(1.2, age * 0.025);
          if (fault.kind === 'spike' && age === 0) lam *= 3.2;
        }
        row[s.key] = pois(lam);
      }
      // repair hours correlate with total findings; the "hidden" fault breaks that relationship
      const total = row.bearing + row.seal + row.blade;
      let hours = 6 + total * 0.35 + r.normal() * 0.8;
      let vib = Math.max(0, Math.round(1 + row.bearing * 0.2 + r.normal() * 0.7));
      if (fault.kind === 'hidden') { hours += 4.5; vib += 4; }
      if (fault.kind === 'spike' && t - fault.start > 0) fault.kind = null;
      row.hours = +hours.toFixed(2);
      row.vib = vib;
      row.t = t;
      return row;
    },
  };
}

export const vec = (row) => [row.bearing, row.seal, row.blade, row.hours, row.vib];

/* ---------- Fictional service bulletin library (for the RAG step) ---------- */
export const BULLETINS = [
  { id: 'SB-104', title: 'Bearing wear trend: borescope inspection interval', keys: ['bearing', 'vibration', 'wear'] },
  { id: 'SB-219', title: 'Carbon seal leakage after oil change procedure update', keys: ['seal', 'leak', 'oil'] },
  { id: 'SB-331', title: 'First-stage blade erosion in sandy environments', keys: ['blade', 'erosion'] },
  { id: 'SB-412', title: 'Extended repair time: check test-cell vibration pickup calibration', keys: ['hours', 'vibration', 'test'] },
  { id: 'SB-507', title: 'Supplier lot change for bearing cages', keys: ['bearing', 'supplier', 'shift'] },
];
export function retrieve(terms) {
  return BULLETINS.map((b) => ({ ...b, score: b.keys.filter((k) => terms.some((t) => t.includes(k))).length }))
    .filter((b) => b.score > 0).sort((a, b) => b.score - a.score).slice(0, 2);
}
