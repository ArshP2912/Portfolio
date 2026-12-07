// Nova: answers questions about the portfolio using only sentences retrieved from it.
// BM25 over sentence-level chunks (light stemming, a small synonym table) plus a few intents with
// direct answers. Every answer cites its sources; a citation scrolls to and highlights that item.
import { $, esc } from '../core/ui.js';
import { icon } from '../core/icons.js';

const STOP = new Set("a an the and or of to in on for with by from at as is are was were be been it its this that what which who whom how does do did has have had can could would should about tell me my your his her their there any some much many i you he she they we us arsh arsh's patel".split(' '));
const stem = (w) => w.replace(/(ing|ed|ies|es|s)$/, (m) => (m === 'ies' ? 'y' : '')).replace(/(.)\1$/, '$1');
const SYN = {
  ml: 'machine learning model', ai: 'artificial intelligence ai', cv: 'computer vision', llm: 'llms language model', llms: 'llm language model',
  job: 'experience role work', work: 'experience role', experience: 'role work', school: 'education university degree', degree: 'education university',
  study: 'education university coursework', studied: 'education coursework', gpa: 'gpa education', hire: 'contact email', reach: 'contact email',
  vision: 'vision inspection defect camera', defect: 'defect inspection vision', anomaly: 'anomaly detection isolation forest cusum',
  sql: 'sql database queries', dashboard: 'dashboard tableau streamlit', finance: 'finance financial investment',
  automation: 'automation workflow agentic', agent: 'agentic', agents: 'agentic', rag: 'rag retrieval', downtime: 'downtime report tool',
};
export const tok = (s) => String(s).toLowerCase().replace(/[^a-z0-9+#\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

function chunksFrom(c, refs) {
  const out = [];
  const add = (text, ref, label) => out.push({ text, ref, label });
  const p = c.profile;
  add(p.summary, 'top', 'Profile');
  add(`Based in ${p.location}.`, 'top', 'Profile');
  c.experience.forEach((e, i) => {
    add(`${e.role} at ${e.company} (${e.dates}, ${e.location}).`, refs.job(i), e.company);
    e.points.forEach((x) => add(x, refs.job(i), e.company));
  });
  c.projects.forEach((x) => {
    add(`${x.title}: ${x.summary}`, refs.proj(x), x.title);
    x.points.forEach((y) => add(y, refs.proj(x), x.title));
    if (x.metrics?.length) add(`${x.title} results: ${x.metrics.map((m) => `${m.value} ${m.label}`).join(', ')}.`, refs.proj(x), x.title);
  });
  c.education.forEach((e, i) => {
    add(`${e.degree}, ${e.school} (${e.dates}), GPA ${e.gpa}.`, refs.edu(i), e.school);
    add(`Coursework for the ${e.degree}: ${e.coursework.join(', ')}.`, refs.edu(i), e.school);
  });
  c.certifications.forEach((x, i) => add(`${x.title} (${x.issuer}, ${x.dates}): ${x.note}`, refs.cert(i), x.title));
  c.skills.forEach((g) => add(`${g.group} skills: ${g.items.join(', ')}.`, 'skills', g.group));
  return out;
}

export function createIndex(content, refs) {
  const chunks = chunksFrom(content, refs);
  const docs = chunks.map((c) => tok(c.text + ' ' + c.label));
  const df = new Map();
  docs.forEach((d) => new Set(d).forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
  const avg = docs.reduce((a, d) => a + d.length, 0) / docs.length;
  const N = docs.length, k1 = 1.2, b = 0.75;
  const search = (q, k = 4) => {
    let terms = tok(q);
    terms = [...new Set(terms.concat(terms.flatMap((t) => (SYN[t] ? tok(SYN[t]) : []))))];
    return docs.map((d, i) => {
      let s = 0;
      for (const t of terms) {
        const f = d.filter((w) => w === t).length;
        if (!f) continue;
        const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
        s += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.length) / avg));
      }
      return { i, s };
    }).filter((r) => r.s > 0).sort((x, y) => y.s - x.s).slice(0, k).map((r) => ({ ...chunks[r.i], score: r.s }));
  };
  return { search, chunks };
}

const HELLO = /^(hi|hello|hey|yo|sup|who are you)\b/i;
const INTENTS = [
  [HELLO, (c) => `Hi! I'm Nova. I answer questions about ${esc(c.profile.name.split(' ')[0])}'s work using only what's on this page, and I cite where each answer comes from.`],
  [/\b(contact|email|reach|hire|get in touch)\b/i, (c) => `Email <a href="mailto:${esc(c.profile.email)}">${esc(c.profile.email)}</a>, or use the contact form at the bottom of the page.`, 'contact'],
  [/\b(resume|cv)\b/i, () => 'The resume PDF opens from the Resume button at the top of the page.', 'resume'],
  [/\b(where (is|does) he|location|located|relocat\w*|based|lives?)\b/i, (c) => `${esc(c.profile.location)}.`],
  [/\b(current(ly)?|right now|these days)\b/i, (c) => { const e = c.experience.find((x) => x.current) || c.experience[0]; return `Currently ${esc(e.role)} at ${esc(e.company)} (since ${esc(e.dates.split('–')[0].trim())}).`; }],
  [/\b(demos?|live|try|play)\b/i, () => 'Several projects run live in your browser. Look for the <b>LIVE</b> badge in Selected work and press "Run it".'],
];

export function createNova(root, S) {
  const index = createIndex(S.content, S.refs);
  root.innerHTML = `<div class="nova__head"><span class="orb"></span><div><b>Nova</b><small>answers only from this page · BM25 over ${index.chunks.length} sentences</small></div>
      <button class="icon-btn" data-close-nova aria-label="Close Nova">${icon('close', 16)}</button></div>
    <div class="nova__log" aria-live="polite"></div>
    <div class="nova__chips">${['What does the downtime tool do?', 'Computer vision experience?', 'How was the Honeywell system built?', 'Education and GPA?', 'How do I contact Arsh?'].map((q) => `<button>${esc(q)}</button>`).join('')}</div>
    <form class="nova__form"><input aria-label="Ask Nova" placeholder="Ask about projects, skills, experience…" autocomplete="off" maxlength="200" /><button class="btn btn--primary" aria-label="Send">${icon('send', 15)}</button></form>`;
  const log = $('.nova__log', root), input = $('input', root);
  const say = (html, who) => { const d = document.createElement('div'); d.className = `msg msg--${who}`; d.innerHTML = html; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; };
  say(INTENTS[0][1](S.content), 'bot');

  function answer(q) {
    const hits = index.search(q, 4);
    const top = hits.length ? hits[0].score : 0;
    const keep = hits.filter((h) => h.score >= top * 0.45);
    const intent = INTENTS.find(([re]) => re.test(q));
    let html = intent ? `<p style="margin:0">${intent[1](S.content)}</p>` : '';
    const cited = [];
    if (keep.length && !(intent && intent[0] === HELLO)) {
      if (!intent) html += `<p style="margin:0">Here's what the page says:</p>`;
      html += `<ul>${keep.map((h) => {
        let n = cited.findIndex((c) => c.label === h.label) + 1;
        if (!n) { cited.push(h); n = cited.length; }
        return `<li>${esc(h.text)} <sup><button data-cite="${n - 1}">[${n}]</button></sup></li>`;
      }).join('')}</ul>`;
      html += `<div class="cites">${cited.map((c, k) => `<button data-cite="${k}">[${k + 1}] ${esc(c.label)} →</button>`).join('')}</div>`;
    }
    if (!html) html = `I couldn't find that on this page. Try asking about a project, a skill, education or experience.`;
    const d = say(html, 'bot');
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cite]');
      if (b) S.goTo(cited[+b.dataset.cite].ref);
    });
    if (intent?.[2] === 'resume') S.openResume();
  }

  function ask(q) {
    q = q.trim();
    if (!q) return;
    say(esc(q), 'user');
    const t = say('<span class="typing"><i></i><i></i><i></i></span>', 'bot');
    setTimeout(() => { t.remove(); answer(q); }, 380);
  }
  $('form', root).addEventListener('submit', (e) => { e.preventDefault(); ask(input.value); input.value = ''; });
  $('.nova__chips', root).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.textContent); });
  return { ask, focus: () => input.focus() };
}
