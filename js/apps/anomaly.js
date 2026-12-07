// Anomaly Lab UI: live stream, four detectors, fault injection, agentic case workflow.
import { $, $$, esc, fitCanvas, cssVar, toast } from '../core/ui.js';
import * as A from '../lab/anomaly-core.js';

const STEPS = ['Ingest', 'Interpret', 'Baseline', 'RAG retrieval', 'Explain', 'Visualize', 'Human review'];
const DET = { p90: { name: 'p90 baseline', c: '--warn' }, cusum: { name: 'CUSUM', c: '--accent-3' }, ewma: { name: 'EWMA', c: '--accent-2' }, iso: { name: 'Isolation Forest', c: '--bad' } };
const WINDOW = 120, WARM = 150, IF_T = 0.62;

export default {
  mount(el) {
    el.innerHTML = `
      <div class="app">
        <div class="eyebrow">Live demo · Honeywell capstone concept</div>
        <h2>Catch a quality problem before it becomes an AOG event</h2>
        <p>A simulated stream of daily repair findings runs through four detectors. Inject a fault and see which one notices first. When one fires, an agentic workflow builds an evidence-backed case for a human to review. All data is synthetic.</p>
        <div class="row" style="justify-content:space-between;margin:10px 0">
          <div class="row">
            <span class="seg" id="anSpeed"><button data-s="0">❚❚</button><button data-s="1" class="is-on">1×</button><button data-s="4">4×</button></span>
            <select class="input" id="anSeries" style="width:auto;height:30px;padding:0 8px">${A.SERIES.map((s) => `<option value="${s.key}">${s.name}</option>`).join('')}</select>
          </div>
          <div class="row">
            <span class="muted mono" style="font-size:11px">inject:</span>
            <button class="btn btn--sm" data-f="shift">Step shift</button>
            <button class="btn btn--sm" data-f="drift">Slow drift</button>
            <button class="btn btn--sm" data-f="spike">Spike</button>
            <button class="btn btn--sm" data-f="hidden" title="Counts look normal; repair hours and vibration mentions rise together">Hidden (multivariate)</button>
            <button class="btn btn--sm" id="anClear">Clear fault</button>
          </div>
        </div>
        <canvas class="chart" id="anMain"></canvas>
        <div class="grid2" style="margin-top:10px">
          <div><span class="field">CUSUM statistic vs limit</span><canvas class="chart" id="anCusum" style="margin-top:4px"></canvas></div>
          <div><span class="field">Isolation Forest anomaly score (all 5 features)</span><canvas class="chart" id="anIso" style="margin-top:4px"></canvas></div>
        </div>
        <div class="grid2" style="margin-top:14px">
          <div class="panel">
            <span class="field">detector scoreboard</span>
            <table class="tbl" style="margin-top:6px" id="anScore"></table>
            <p class="note" style="margin-bottom:0">Delay = days from fault injection to first alarm. False alarms counted only while no fault is active.</p>
          </div>
          <div class="panel">
            <span class="field">agentic case workflow</span>
            <div class="an__steps" id="anSteps">${STEPS.map((s) => `<span>${s}</span>`).join('')}</div>
            <div class="an__log" id="anLog"><div class="muted">Waiting for an alarm…</div></div>
          </div>
        </div>
        <p class="note">The capstone uses an LLM for the narrative step; here it is templated from the same evidence so the demo runs offline.</p>
      </div>`;

    /* ---------- State ---------- */
    let stream, hist, iso, det, score, fault, speed = 1, timer = null, series = 'bearing', caseBusy = false, lastCase = -99, alive = true, warming = false;
    const legendC = (k) => cssVar(DET[k].c);

    function reset() {
      stream = A.createStream(3 + Math.floor(Math.random() * 1000));
      hist = Array.from({ length: WARM }, () => stream.next());
      fitBaselines();
      score = Object.fromEntries(Object.keys(DET).map((k) => [k, { delay: null, fa: 0 }]));
      fault = null;
      hist.forEach((r) => { r.flags = {}; });
    }
    function fitBaselines() {
      const xs = hist.slice(-WARM).map((r) => r[series]);
      const mu = A.mean(xs), sd = A.std(xs);
      det = { mu, sd, cusum: new A.Cusum(mu, sd), ewma: new A.Ewma(mu, sd) };
      iso = new A.IsolationForest({ seed: 11 }).fit(hist.slice(-200).filter((r) => !r.fault).map(A.vec));
    }

    function step() {
      const r = stream.next();
      r.fault = !!stream.fault.kind || (fault && fault.kind === 'spike' && r.t - fault.t0 < 1);
      const x = r[series];
      const base = hist.slice(-60).map((h) => h[series]);
      r.p75 = A.percentile(base, 0.75); r.p90 = A.percentile(base, 0.9);
      const prev = hist[hist.length - 1];
      const c = det.cusum.update(x), e = det.ewma.update(x);
      r.cusum = c.stat; r.climit = c.limit; r.ewma = e.z; r.ucl = e.ucl;
      r.iso = iso.score(A.vec(r));
      r.flags = {
        p90: x > r.p90 && prev[series] > prev.p90,   // two days in a row above p90
        cusum: c.alarm, ewma: e.alarm && !prev.flags?.ewma, iso: r.iso > IF_T,
      };
      hist.push(r);
      if (hist.length > 600) hist.shift();
      if (r.t % 60 === 0) iso = new A.IsolationForest({ seed: r.t }).fit(hist.slice(-220).filter((h) => !h.fault && !Object.values(h.flags || {}).some(Boolean)).map(A.vec));
      if (warming) return;
      // scoreboard
      for (const k of Object.keys(DET)) {
        if (!r.flags[k]) continue;
        if (fault) { if (score[k].delay == null) score[k].delay = r.t - fault.t0 + 1; }
        else if (!stream.fault.kind) score[k].fa++;
      }
      const fired = Object.keys(r.flags).filter((k) => r.flags[k]);
      if (fired.length && !caseBusy && r.t - lastCase > 8) openCase(r, fired);
      draw(); renderScore();
    }

    /* ---------- Agentic case ---------- */
    function openCase(r, fired) {
      caseBusy = true; lastCase = r.t;
      const steps = $$('#anSteps span', el);
      const sName = A.SERIES.find((s) => s.key === series).name;
      // Feature contributions for the forest: z-score vs recent normal history
      const normal = hist.slice(-120, -1).filter((h) => !h.fault);
      const contrib = A.FEATURES.map((f, i) => {
        const col = normal.map((h) => A.vec(h)[i]);
        return { f, z: (A.vec(r)[i] - A.mean(col)) / A.std(col) };
      }).sort((a, b) => b.z - a.z);
      const terms = [series, ...contrib.filter((c) => c.z > 1.5).map((c) => c.f.toLowerCase()), ...(fired.includes('cusum') || fired.includes('ewma') ? ['shift'] : [])];
      const docs = A.retrieve(terms);
      const evidence = [];
      if (fired.includes('p90')) evidence.push(`${sName.toLowerCase()} = ${r[series]}, above the rolling p90 (${r.p90.toFixed(1)}) for 2 days`);
      if (fired.includes('cusum')) evidence.push(`CUSUM crossed its limit (${r.climit.toFixed(1)}), a sustained upward shift`);
      if (fired.includes('ewma')) evidence.push(`EWMA ${r.ewma.toFixed(1)} is above its control limit ${r.ucl.toFixed(1)}`);
      if (fired.includes('iso')) evidence.push(`Isolation Forest score ${r.iso.toFixed(2)} (normal < ${IF_T}); biggest deviation: ${contrib[0].f} (${contrib[0].z >= 0 ? '+' : ''}${contrib[0].z.toFixed(1)}σ)`);
      const narrative = `<b>Day ${r.t}:</b> ${evidence.join('; ')}.${docs.length ? ` Related bulletins: ${docs.map((d) => `<u>${d.id}</u> ${esc(d.title)}`).join('; ')}.` : ''} Suggested: inspect recent units for ${contrib[0].z > 1.5 ? esc(contrib[0].f) : esc(sName.toLowerCase())} before next shipment.`;
      let i = 0;
      const adv = () => {
        if (!alive) return;
        steps.forEach((s, k) => { s.classList.toggle('is-on', k === i); s.classList.toggle('is-done', k < i); });
        if (i === 6) {
          const log = $('#anLog', el);
          if (log.firstElementChild?.classList.contains('muted')) log.innerHTML = '';
          const item = document.createElement('div');
          item.innerHTML = `${narrative}<div class="row" style="margin-top:6px"><button class="btn btn--sm" data-v="1">Confirm</button><button class="btn btn--sm" data-v="0">Dismiss</button><span class="muted" style="font-size:11px">${fired.map((k) => DET[k].name).join(' · ')}</span></div>`;
          item.addEventListener('click', (e) => {
            const b = e.target.closest('[data-v]'); if (!b) return;
            item.querySelector('.row').innerHTML = `<span class="badge ${b.dataset.v === '1' ? 'badge--ok' : 'badge--warn'}">${b.dataset.v === '1' ? 'confirmed by reviewer' : 'dismissed as noise'}</span>`;
          });
          log.prepend(item);
          caseBusy = false;
          return;
        }
        i++; setTimeout(adv, 280);
      };
      adv();
    }

    /* ---------- Drawing ---------- */
    let main, cus, isoC;
    function sizeCanvases() {
      main = fitCanvas($('#anMain', el), 230);
      cus = fitCanvas($('#anCusum', el), 110);
      isoC = fitCanvas($('#anIso', el), 110);
    }
    function frame(c, data, maxV, minV = 0, pad = 26) {
      const { ctx, w, h } = c;
      ctx.clearRect(0, 0, w, h);
      const X = (i) => pad + (i / (WINDOW - 1)) * (w - pad - 8);
      const Y = (v) => h - 16 - ((v - minV) / (maxV - minV || 1)) * (h - 28);
      ctx.font = '10px JetBrains Mono, monospace'; ctx.fillStyle = cssVar('--text-3');
      ctx.strokeStyle = cssVar('--border'); ctx.lineWidth = 1;
      for (let k = 0; k <= 2; k++) { const v = minV + ((maxV - minV) * k) / 2; ctx.beginPath(); ctx.moveTo(pad, Y(v)); ctx.lineTo(w - 8, Y(v)); ctx.stroke(); ctx.fillText(v.toFixed(v < 2 ? 2 : 0), 2, Y(v) + 3); }
      // fault shading
      ctx.fillStyle = cssVar('--bad') + '1a';
      data.forEach((r, i) => { if (r.fault) ctx.fillRect(X(i) - (w - pad) / WINDOW / 2, 4, (w - pad) / WINDOW + 0.5, h - 20); });
      return { X, Y, ctx, w, h };
    }
    function line(g, data, key, color, dash) {
      const { ctx, X, Y } = g;
      ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.setLineDash(dash || []);
      ctx.beginPath();
      data.forEach((r, i) => (i ? ctx.lineTo(X(i), Y(r[key])) : ctx.moveTo(X(i), Y(r[key]))));
      ctx.stroke(); ctx.setLineDash([]);
    }
    function draw() {
      if (!main) return;
      const data = hist.slice(-WINDOW);
      const maxV = Math.max(...data.map((r) => Math.max(r[series], r.p90 || 0))) * 1.15 + 1;
      const g = frame(main, data, maxV);
      // p75-p90 band
      g.ctx.fillStyle = cssVar('--warn') + '22';
      g.ctx.beginPath();
      data.forEach((r, i) => (i ? g.ctx.lineTo(g.X(i), g.Y(r.p90 ?? 0)) : g.ctx.moveTo(g.X(i), g.Y(r.p90 ?? 0))));
      for (let i = data.length - 1; i >= 0; i--) g.ctx.lineTo(g.X(i), g.Y(data[i].p75 ?? 0));
      g.ctx.fill();
      // bars
      const bw = Math.max(2, (g.w - 34) / WINDOW - 1.5);
      data.forEach((r, i) => { g.ctx.fillStyle = cssVar('--text-3') + '88'; g.ctx.fillRect(g.X(i) - bw / 2, g.Y(r[series]), bw, g.Y(0) - g.Y(r[series])); });
      line(g, data.filter((r) => r.ewma != null).length === data.length ? data : data.map((r) => ({ ...r, ewma: r.ewma ?? det.mu })), 'ewma', legendC('ewma'));
      line(g, data.map((r) => ({ ...r, ucl: r.ucl ?? det.ewma.ucl })), 'ucl', legendC('ewma'), [4, 4]);
      // alarm markers
      data.forEach((r, i) => {
        let k = 0;
        for (const d of Object.keys(DET)) if (r.flags?.[d]) { g.ctx.fillStyle = legendC(d); g.ctx.beginPath(); g.ctx.arc(g.X(i), 10 + k * 7, 3, 0, 7); g.ctx.fill(); k++; }
      });
      // legend
      g.ctx.font = '10.5px Inter, sans-serif';
      let lx = 34;
      [['count', cssVar('--text-3')], ['p75–p90 band', cssVar('--warn')], ['EWMA + limit', legendC('ewma')], ...Object.keys(DET).map((d) => [DET[d].name + ' alarm', legendC(d)])].forEach(([t, c]) => {
        g.ctx.fillStyle = c; g.ctx.fillRect(lx, g.h - 10, 8, 3); g.ctx.fillStyle = cssVar('--text-3'); g.ctx.fillText(t, lx + 11, g.h - 6); lx += g.ctx.measureText(t).width + 24;
      });
      // CUSUM
      const cm = Math.max(det.cusum.h * 1.3, ...data.map((r) => r.cusum ?? 0));
      const gc = frame(cus, data, cm);
      line(gc, data.map((r) => ({ ...r, cusum: r.cusum ?? 0 })), 'cusum', legendC('cusum'));
      gc.ctx.strokeStyle = cssVar('--bad'); gc.ctx.setLineDash([4, 4]); gc.ctx.beginPath(); gc.ctx.moveTo(26, gc.Y(det.cusum.h)); gc.ctx.lineTo(gc.w - 8, gc.Y(det.cusum.h)); gc.ctx.stroke(); gc.ctx.setLineDash([]);
      // IF
      const gi = frame(isoC, data, 0.85, 0.35);
      line(gi, data.map((r) => ({ ...r, iso: Math.max(0.35, r.iso ?? 0.45) })), 'iso', legendC('iso'));
      gi.ctx.strokeStyle = cssVar('--bad'); gi.ctx.setLineDash([4, 4]); gi.ctx.beginPath(); gi.ctx.moveTo(26, gi.Y(IF_T)); gi.ctx.lineTo(gi.w - 8, gi.Y(IF_T)); gi.ctx.stroke(); gi.ctx.setLineDash([]);
    }
    function renderScore() {
      $('#anScore', el).innerHTML = `<tr><th>detector</th><th>delay</th><th>false alarms</th></tr>` + Object.keys(DET).map((k) => `
        <tr style="cursor:default"><td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${legendC(k)};margin-right:6px"></span>${DET[k].name}</td>
        <td class="mono">${fault ? (score[k].delay != null ? score[k].delay + ' d' : '…') : '–'}</td><td class="mono">${score[k].fa}</td></tr>`).join('');
    }

    /* ---------- Controls ---------- */
    const setSpeed = (s) => {
      speed = s; clearInterval(timer);
      if (s) timer = setInterval(step, s === 4 ? 110 : 420);
      $$('#anSpeed button', el).forEach((b) => b.classList.toggle('is-on', +b.dataset.s === s));
    };
    el.addEventListener('click', (e) => {
      const sp = e.target.closest('[data-s]'); if (sp) setSpeed(+sp.dataset.s);
      const f = e.target.closest('[data-f]');
      if (f) {
        stream.inject(f.dataset.f, series);
        fault = { kind: f.dataset.f, t0: hist[hist.length - 1].t + 1 };
        for (const k of Object.keys(score)) score[k].delay = null;
        $$('[data-f]', el).forEach((b) => b.classList.toggle('is-on', b === f));
        toast(`Injected: ${f.textContent.toLowerCase()} on ${A.SERIES.find((s) => s.key === series).name.toLowerCase()}`);
        if (!speed) setSpeed(1);
        renderScore();
      }
    });
    $('#anClear', el).addEventListener('click', () => { stream.clear(); fault = null; $$('[data-f]', el).forEach((b) => b.classList.remove('is-on')); fitBaselines(); renderScore(); });
    $('#anSeries', el).addEventListener('change', (e) => { series = e.target.value; stream.clear(); fault = null; fitBaselines(); draw(); renderScore(); });
    const onTheme = () => draw();
    window.addEventListener('themechange', onTheme);

    reset();
    sizeCanvases();
    warming = true;
    for (let i = 0; i < WINDOW; i++) step();   // fill the charts with computed values
    warming = false;
    draw(); renderScore();
    setSpeed(1);

    return {
      onResize: () => { sizeCanvases(); draw(); },
      destroy: () => { alive = false; clearInterval(timer); window.removeEventListener('themechange', onTheme); },
    };
  },
};
