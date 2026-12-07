// Clinical ML: operating-point explorer. Scores are simulated from a binormal model
// whose separation matches the reported ROC-AUC (0.9376), with the dataset's class balance.
import { $, $$, esc, fitCanvas, cssVar } from '../core/ui.js';
import { mulberry32 } from '../lab/rng.js';

// Inverse normal CDF (Acklam) to set separation from AUC: AUC = Phi(d / sqrt(2))
function probit(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const tail = (q) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5, s = q * q;
  return ((((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * q) / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1);
}

export default {
  mount(el, ctx) {
    const AUC = 0.9376, NPOS = 508, NNEG = 410;
    const dprime = Math.SQRT2 * Math.abs(probit(AUC));
    const r = mulberry32(918);
    const sig = (z) => 1 / (1 + Math.exp(-z));
    const pts = [];
    for (let i = 0; i < NPOS; i++) pts.push({ y: 1, s: sig(1.35 * (r.normal() + dprime / 2)) });
    for (let i = 0; i < NNEG; i++) pts.push({ y: 0, s: sig(1.35 * (r.normal() - dprime / 2)) });
    pts.sort((a, b) => b.s - a.s);
    // Empirical ROC + AUC (Mann–Whitney)
    const roc = [{ fpr: 0, tpr: 0, t: 1 }];
    let tp = 0, fp = 0, aucSum = 0;
    for (const p of pts) { if (p.y) tp++; else { fp++; aucSum += tp; } roc.push({ fpr: fp / NNEG, tpr: tp / NPOS, t: p.s }); }
    const empAUC = aucSum / (NPOS * NNEG);
    const at = (t) => {
      let TP = 0, FP = 0;
      for (const p of pts) if (p.s >= t) (p.y ? TP++ : FP++);
      const FN = NPOS - TP, TN = NNEG - FP;
      return { TP, FP, FN, TN, recall: TP / NPOS, spec: TN / NNEG, prec: TP / Math.max(1, TP + FP), acc: (TP + TN) / pts.length, f1: (2 * TP) / Math.max(1, 2 * TP + FP + FN) };
    };
    // threshold that gives the reported 91% recall
    const reported = pts.filter((p) => p.y)[Math.floor(NPOS * 0.91) - 1].s;
    let t = reported, costRatio = 5;

    el.innerHTML = `
      <div class="app">
        <div class="eyebrow">Interactive · Clinical ML: heart disease risk</div>
        <h2>Accuracy is easy. Choosing the threshold is the real decision.</h2>
        <p>The final model (an SVM tuned with GridSearchCV on 918 patient records, ROC-AUC 0.9376) outputs a risk score. Where you cut that score decides who gets flagged. In screening, a missed patient usually costs far more than an extra follow-up, so I tuned for recall.</p>
        <div class="grid2" style="margin-top:10px">
          <div>
            <span class="field">score distribution · drag the threshold</span>
            <canvas class="chart" id="hHist" style="margin-top:4px;cursor:ew-resize;touch-action:none"></canvas>
            <div class="row" style="margin-top:10px"><label class="field" style="flex:1">threshold <span id="hT" class="mono"></span><input type="range" id="hRange" min="0.02" max="0.98" step="0.005" /></label></div>
            <div class="row"><button class="btn btn--sm" id="hRep">Reported operating point (91% recall)</button><button class="btn btn--sm" id="hCost">Minimise cost</button>
              <label class="field" style="flex:1;min-width:150px">a miss costs <b id="hCR" class="mono"></b>× a false alarm<input type="range" id="hCostR" min="1" max="20" step="1" value="5" /></label></div>
          </div>
          <div>
            <span class="field">ROC curve · empirical AUC <b class="mono" id="hAuc"></b></span>
            <canvas class="chart" id="hRoc" style="margin-top:4px"></canvas>
          </div>
        </div>
        <div class="grid2" style="margin-top:14px">
          <div class="cm" id="hCM"></div>
          <div class="kpis" id="hKpi"></div>
        </div>
        <p class="note">Scores here are simulated from a binormal model whose separation reproduces the reported AUC (empirical ${empAUC.toFixed(4)}) with the dataset's 508/410 class split, so you can explore the trade-off; they are not patient data.</p>
      </div>`;
    $('#hAuc', el).textContent = empAUC.toFixed(4);

    let hist, rocC;
    const size = () => { hist = fitCanvas($('#hHist', el), 200); rocC = fitCanvas($('#hRoc', el), 260); };

    function draw() {
      const m = at(t);
      $('#hT', el).textContent = t.toFixed(3);
      $('#hRange', el).value = t;
      $('#hCR', el).textContent = costRatio;
      $('#hCM', el).innerHTML = `<div class="h"></div><div class="h">predicted disease</div><div class="h">predicted healthy</div>
        <div class="h" style="writing-mode:vertical-rl;transform:rotate(180deg)">disease</div><div class="tp"><b>${m.TP}</b>true positive</div><div class="fn"><b>${m.FN}</b>missed</div>
        <div class="h" style="writing-mode:vertical-rl;transform:rotate(180deg)">healthy</div><div><b>${m.FP}</b>false alarm</div><div><b>${m.TN}</b>true negative</div>`;
      $('#hKpi', el).innerHTML = [['recall', m.recall], ['precision', m.prec], ['specificity', m.spec], ['accuracy', m.acc], ['F1', m.f1], ['cost', (m.FN * costRatio + m.FP)]]
        .map(([k, v]) => `<div class="kpi"><b>${k === 'cost' ? v : Math.round(v * 100) + '%'}</b><span>${k}</span></div>`).join('');

      // histogram
      const { ctx, w, h } = hist;
      ctx.clearRect(0, 0, w, h);
      const B = 40, pos = new Array(B).fill(0), neg = new Array(B).fill(0);
      for (const p of pts) (p.y ? pos : neg)[Math.min(B - 1, Math.floor(p.s * B))]++;
      const mx = Math.max(...pos, ...neg);
      const bw = (w - 20) / B;
      const X = (s) => 10 + s * (w - 20);
      for (let i = 0; i < B; i++) {
        ctx.fillStyle = cssVar('--accent-2') + '99'; ctx.fillRect(10 + i * bw, h - 20 - (neg[i] / mx) * (h - 40), bw - 1, (neg[i] / mx) * (h - 40));
        ctx.fillStyle = cssVar('--bad') + '99'; ctx.fillRect(10 + i * bw, h - 20 - (pos[i] / mx) * (h - 40), bw - 1, (pos[i] / mx) * (h - 40));
      }
      ctx.strokeStyle = cssVar('--text'); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X(t), 8); ctx.lineTo(X(t), h - 18); ctx.stroke();
      ctx.font = '10.5px Inter, sans-serif'; ctx.fillStyle = cssVar('--text-3');
      ctx.fillText('healthy', 14, 14); ctx.fillStyle = cssVar('--bad'); ctx.fillText('disease', w - 56, 14);
      ctx.fillStyle = cssVar('--text-3'); ctx.fillText('0', 8, h - 6); ctx.fillText('risk score →', w / 2 - 28, h - 6); ctx.fillText('1', w - 16, h - 6);

      // ROC
      const R = rocC, P = 30, S = Math.min(R.w, R.h) - P - 10;
      const rx = (v) => P + v * S, ry = (v) => R.h - P - v * S + 10;
      R.ctx.clearRect(0, 0, R.w, R.h);
      R.ctx.strokeStyle = cssVar('--border'); R.ctx.setLineDash([3, 3]); R.ctx.beginPath(); R.ctx.moveTo(rx(0), ry(0)); R.ctx.lineTo(rx(1), ry(1)); R.ctx.stroke(); R.ctx.setLineDash([]);
      R.ctx.strokeRect(rx(0), ry(1), S, S);
      R.ctx.fillStyle = cssVar('--accent') + '22'; R.ctx.beginPath(); R.ctx.moveTo(rx(0), ry(0)); roc.forEach((p) => R.ctx.lineTo(rx(p.fpr), ry(p.tpr))); R.ctx.lineTo(rx(1), ry(0)); R.ctx.fill();
      R.ctx.strokeStyle = cssVar('--accent'); R.ctx.lineWidth = 2; R.ctx.beginPath(); roc.forEach((p, i) => (i ? R.ctx.lineTo(rx(p.fpr), ry(p.tpr)) : R.ctx.moveTo(rx(p.fpr), ry(p.tpr)))); R.ctx.stroke();
      R.ctx.fillStyle = cssVar('--text'); R.ctx.beginPath(); R.ctx.arc(rx(1 - m.spec), ry(m.recall), 5, 0, 7); R.ctx.fill();
      R.ctx.font = '10.5px Inter, sans-serif'; R.ctx.fillStyle = cssVar('--text-3');
      R.ctx.fillText('false positive rate →', rx(0.3), R.h - 6);
      R.ctx.save(); R.ctx.translate(12, ry(0.25)); R.ctx.rotate(-Math.PI / 2); R.ctx.fillText('recall →', 0, 0); R.ctx.restore();
    }

    const setT = (v) => { t = Math.max(0.02, Math.min(0.98, v)); draw(); };
    $('#hRange', el).addEventListener('input', (e) => setT(+e.target.value));
    $('#hRep', el).addEventListener('click', () => setT(reported));
    $('#hCostR', el).addEventListener('input', (e) => { costRatio = +e.target.value; draw(); });
    $('#hCost', el).addEventListener('click', () => {
      let best = t, bestC = Infinity;
      for (let v = 0.02; v <= 0.98; v += 0.005) { const m = at(v); const c = m.FN * costRatio + m.FP; if (c < bestC) { bestC = c; best = v; } }
      setT(best);
    });
    const hc = $('#hHist', el);
    const drag = (e) => { const b = hc.getBoundingClientRect(); setT((e.clientX - b.left - 10) / (b.width - 20)); };
    hc.addEventListener('pointerdown', (e) => { hc.setPointerCapture(e.pointerId); drag(e); hc.addEventListener('pointermove', drag); });
    hc.addEventListener('pointerup', () => hc.removeEventListener('pointermove', drag));
    const onTheme = () => draw();
    window.addEventListener('themechange', onTheme);
    size(); draw();
    return { onResize: () => { size(); draw(); }, destroy: () => window.removeEventListener('themechange', onTheme) };
  },
};
