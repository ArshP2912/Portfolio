// Entry point. Renders the portfolio from data/content.json, runs the ink simulation behind it,
// and opens live demos and documents in a sheet. Nova answers questions from the page itself.
import { $, $$, esc, clamp, copyText, toast, reduceMotion } from './core/ui.js';
import { icon } from './core/icons.js';
import { startInk } from './ink/hero.js';
import { createNova } from './site/nova.js';

const root = document.documentElement;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const DEMOS = {
  anomaly: { label: 'Anomaly Lab', note: 'Simulated repair stream and fictional service bulletins. No Honeywell data.' },
  heart: { label: 'Threshold explorer', note: 'Scores simulated to match the real model’s ROC-AUC (0.9376) and class balance. No patient data.' },
};

/* ---------- Theme ---------- */
function setTheme(t) {
  root.dataset.theme = t;
  try { localStorage.setItem('ap-theme', t); } catch {}
  $('meta[name="theme-color"]')?.setAttribute('content', t === 'light' ? '#f3f1ec' : '#07080b');
  window.dispatchEvent(new CustomEvent('themechange', { detail: t }));
}

/* ---------- Content (with admin draft preview) ---------- */
async function loadContent() {
  if (new URLSearchParams(location.search).has('preview')) {
    try {
      const d = JSON.parse(localStorage.getItem('ap-draft'));
      if (d?.profile) { setTimeout(() => toast('Previewing your unpublished draft'), 800); return d; }
    } catch {}
  }
  const r = await fetch('data/content.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('content.json ' + r.status);
  return r.json();
}

/* ---------- Rendering ---------- */
const refs = {
  job: (i) => 'x-' + i,
  proj: (p) => 'p-' + slug(p.id),
  edu: (i) => 'e-' + i,
  cert: (i) => 'c-' + i,
};

function render(c) {
  const p = c.profile;
  const words = p.name.split(' ');
  $('#heroStatus').textContent = p.status;
  $('#heroName').innerHTML = words.map((w) => `<span data-w>${esc(w)}</span>`).join(' ');
  $('#heroRoles').innerHTML = p.roles.map((r) => `<span>${esc(r)}</span>`).join('');
  $('#heroTag').textContent = p.tagline;
  $('#brand').textContent = p.name;
  document.title = `${p.name} · AI systems & machine learning`;

  $('#stats').innerHTML = c.stats.map((s) => `<div class="stat"><b data-count="${s.value}" data-dec="${s.decimals}" data-suf="${esc(s.suffix)}">${Number(s.value).toFixed(s.decimals)}${esc(s.suffix)}</b><span>${esc(s.label)}</span></div>`).join('');

  $('#workList').innerHTML = c.projects.map((x, i) => `
    <article class="proj reveal" id="${refs.proj(x)}">
      <button class="proj__row" aria-expanded="false" aria-controls="${refs.proj(x)}-b">
        <span class="proj__i">${String(i + 1).padStart(2, '0')}</span>
        <span><span class="proj__title">${esc(x.title)}</span><span class="proj__sub">${esc(x.subtitle)}</span></span>
        <span class="proj__meta">${x.app && DEMOS[x.app] ? '<span class="live">LIVE</span>' : ''}<span class="dates">${esc(x.dates)}</span><span class="plus" aria-hidden="true"></span></span>
      </button>
      <div class="proj__body" id="${refs.proj(x)}-b"><div><div class="proj__inner">
        <div>
          <p class="proj__summary">${esc(x.summary)}</p>
          ${x.pipeline ? `<div class="pipe">${x.pipeline.map((s, k) => `<span><b>${k + 1}</b>${esc(s)}</span>`).join('')}</div>` : ''}
          <ul class="proj__points">${x.points.map((y) => `<li>${esc(y)}</li>`).join('')}</ul>
          <div class="tags">${x.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        </div>
        <div class="proj__side">
          ${(x.metrics || []).map((m) => `<div class="metric"><b>${esc(m.value)}</b><span>${esc(m.label)}</span></div>`).join('')}
          ${x.app && DEMOS[x.app] ? `<button class="btn btn--primary" data-demo="${esc(x.app)}">${icon('play', 13)}Run ${esc(DEMOS[x.app].label)}</button>` : ''}
          ${(x.links || []).map((l) => `<a class="btn btn--sm" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a>`).join('')}
        </div>
      </div></div></div>
    </article>`).join('');

  $('#xpList').innerHTML = c.experience.map((e, i) => `
    <div class="xp__item reveal" id="${refs.job(i)}">
      <div class="xp__when"><b>${esc(e.dates)}</b>${esc(e.location || '')}</div>
      <div class="xp__what">
        <h3 class="xp__role">${esc(e.role)}</h3>
        <div class="xp__co">${esc(e.company)}${e.current ? '<span class="now">● now</span>' : ''}</div>
        <ul>${e.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <div class="tags">${(e.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
          ${e.app && DEMOS[e.app] ? `<button class="btn btn--sm" data-demo="${esc(e.app)}" style="margin-left:6px">${icon('play', 12)}Try ${esc(DEMOS[e.app].label)}</button>` : ''}</div>
      </div>
    </div>`).join('');

  $('#skillList').innerHTML = c.skills.map((g) => `<div class="skill reveal"><h3>${esc(g.group)}</h3><ul>${g.items.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`).join('');

  $('#eduList').innerHTML = c.education.map((e, i) => `
    <div class="card reveal" id="${refs.edu(i)}">
      <div class="eyebrow">${esc(e.dates)}</div>
      <h3>${esc(e.degree)}</h3>
      <p>${esc(e.school)}${e.location ? ' · ' + esc(e.location) : ''}</p>
      <div class="gpa">${esc(String(e.gpa).split('/')[0].trim())}<small>GPA / ${esc((String(e.gpa).split('/')[1] || '4.0').trim())}</small></div>
      <div class="tags" style="margin-top:14px">${e.coursework.map((x) => `<span class="tag">${esc(x)}</span>`).join('')}</div>
    </div>`).join('');
  $('#certList').innerHTML = c.certifications.map((x, i) => `<div class="cert reveal" id="${refs.cert(i)}"><b>${esc(x.title)}</b><span>${esc(x.issuer)} · ${esc(x.dates)}</span><p>${esc(x.note)}</p></div>`).join('');

  $('#contactEmail').innerHTML = `${icon('contact', 15)}${esc(p.email)}`;
  $('#contactLinks').innerHTML = `<a class="btn" href="${esc(p.linkedin)}" target="_blank" rel="noopener">${icon('linkedin', 15)}LinkedIn</a>`
    + (p.github ? `<a class="btn" href="${esc(p.github)}" target="_blank" rel="noopener">${icon('github', 15)}GitHub</a>` : '');
  $('#contactNote').textContent = 'Messages go straight to my inbox.';
  $('#footName').textContent = `© ${new Date().getFullYear()} ${p.name}`;
}

/* ---------- Sheet ---------- */
function createSheet() {
  let el = null, scrim = null, api = null, returnFocus = null;
  function close() {
    if (!el) return;
    try { api?.destroy?.(); } catch (e) { console.warn(e); }
    el.remove(); scrim.remove();
    el = scrim = api = null;
    document.body.style.overflow = '';
    if (location.hash.startsWith('#demo/') || location.hash === '#resume' || location.hash === '#how') history.replaceState(null, '', location.pathname + location.search);
    returnFocus?.focus?.({ preventScroll: true });
  }
  async function open({ title, narrow, render, hash }) {
    close();
    returnFocus = document.activeElement;
    scrim = document.createElement('div'); scrim.className = 'scrim';
    el = document.createElement('div');
    el.className = 'sheet' + (narrow ? ' sheet--narrow' : '');
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', title);
    el.innerHTML = `<div class="sheet__bar"><div class="sheet__title">${esc(title)}</div><button class="icon-btn" data-close aria-label="Close">${icon('close', 18)}</button></div><div class="sheet__body"></div>`;
    document.body.append(scrim, el);
    document.body.style.overflow = 'hidden';
    scrim.addEventListener('click', close);
    $('[data-close]', el).addEventListener('click', close);
    $('[data-close]', el).focus();
    if (hash) history.replaceState(null, '', '#' + hash);
    const mine = el;
    const res = await render($('.sheet__body', el));
    if (el !== mine) { try { res?.destroy?.(); } catch {} return; }
    api = res || null;
    setTimeout(() => api?.onResize?.(), 520);
  }
  window.addEventListener('resize', () => api?.onResize?.());
  return { open, close, get isOpen() { return !!el; } };
}

/* ---------- Main ---------- */
async function main() {
  const content = await loadContent();
  render(content);
  const p = content.profile;
  const sheet = createSheet();

  // Ink
  const inkCanvas = $('#ink');
  const ink = startInk({ canvas: inkCanvas, title: $('#heroName') });
  const fadeInk = () => { inkCanvas.style.opacity = String(1 - 0.72 * clamp(scrollY / (innerHeight * 0.85), 0, 1)); };
  fadeInk();

  // Nav state
  const nav = $('#nav');
  const onScroll = () => { nav.classList.toggle('is-solid', scrollY > 30); fadeInk(); };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Reveal on scroll; section headings release a puff of ink.
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.add('is-in');
    if (e.target.matches('.sec__head')) ink?.puff(e.target.querySelector('.sec__title'));
    io.unobserve(e.target);
  }), { threshold: 0.25, rootMargin: '0px 0px -8% 0px' });
  $$('.reveal').forEach((el) => io.observe(el));

  // Active nav link
  const links = $$('.nav__links a');
  const secIO = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) links.forEach((a) => a.classList.toggle('is-on', a.getAttribute('href') === '#' + e.target.id));
  }), { rootMargin: '-45% 0px -50% 0px' });
  $$('main section[id]').forEach((s) => secIO.observe(s));

  // Count-up stats
  const statIO = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    statIO.disconnect();
    if (reduceMotion()) return;
    $$('[data-count]').forEach((b) => {
      const v = +b.dataset.count, dec = +b.dataset.dec, suf = b.dataset.suf, t0 = performance.now();
      const tick = (now) => { const k = Math.min(1, (now - t0) / 1400), e2 = 1 - (1 - k) ** 3; b.textContent = (v * e2).toFixed(dec) + suf; if (k < 1) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
  }), { threshold: 0.6 });
  statIO.observe($('#stats'));

  // Project accordion
  $('#workList').addEventListener('click', (e) => {
    const row = e.target.closest('.proj__row');
    if (!row) return;
    const art = row.closest('.proj');
    const open = art.classList.toggle('is-open');
    row.setAttribute('aria-expanded', open);
  });

  // Demos
  async function openDemo(app) {
    const D = DEMOS[app];
    if (!D) return;
    await sheet.open({
      title: D.label, hash: 'demo/' + app,
      render: async (body) => {
        body.innerHTML = `<div class="demo-note">${icon('info', 14)}<span>${esc(D.note)}</span></div><div class="demo-host"><p class="note" style="padding:24px">Loading ${esc(D.label)}…</p></div>`;
        try {
          const mod = await import(`./apps/${app}.js`);
          const host = $('.demo-host', body);
          host.innerHTML = '';
          return mod.default.mount(host, { content }) || null;
        } catch (err) {
          console.error(err);
          $('.demo-host', body).innerHTML = `<p class="note" style="padding:24px">This demo couldn't load in your browser.</p>`;
          return null;
        }
      },
    });
  }
  document.addEventListener('click', (e) => {
    const d = e.target.closest('[data-demo]');
    if (d) { e.preventDefault(); openDemo(d.dataset.demo); }
  });

  // Resume and "how it's built"
  const openResume = () => sheet.open({
    title: 'Resume', hash: 'resume',
    render: (body) => {
      body.innerHTML = `<div style="display:flex;flex-direction:column;height:100%">
        <div style="display:flex;gap:6px;padding:12px 18px;border-bottom:1px solid var(--border)">
          <a class="btn btn--sm btn--primary" href="${esc(p.resume)}" download>Download PDF</a>
          <a class="btn btn--sm" href="${esc(p.resume)}" target="_blank" rel="noopener">Open in new tab</a>
        </div>
        <iframe src="${esc(p.resume)}#view=FitH" title="Resume PDF" style="flex:1;border:0;width:100%;background:#fff"></iframe></div>`;
    },
  });
  const openHow = () => sheet.open({
    title: 'How this site is built', narrow: true, hash: 'how',
    render: (body) => {
      const rows = [
        ['Ink', 'A stable-fluids solver (Stam, 1999) on the GPU in WebGL: semi-Lagrangian advection, vorticity confinement, a Jacobi pressure solve and gradient subtraction each frame. Your cursor adds force and dye; the page scroll pushes the fluid.'],
        ['Title', 'The heading is real, selectable text. A mask of its glyphs is drawn every time it moves and keeps re-inking the fluid, so stirring drags ink off the letters.'],
        ['Live demos', 'Anomaly Lab (CUSUM, EWMA and an Isolation Forest on a simulated repair stream) and the clinical threshold explorer run in your browser on synthetic data.'],
        ['Nova', 'BM25 retrieval over every sentence on the page. Answers are built only from retrieved sentences, with citations.'],
        ['Stack', 'Plain ES modules, no framework, no build step, hosted on GitHub Pages. Content comes from one JSON file.'],
      ];
      body.innerHTML = `<article class="doc"><div class="eyebrow">Colophon</div><h2>Built from scratch</h2>
        <table>${rows.map(([a, b]) => `<tr><td style="width:96px;font-weight:500">${a}</td><td style="color:var(--text-2)">${b}</td></tr>`).join('')}</table>
        <p class="note" style="margin-top:16px">No employer or plant data is used anywhere on this site.</p></article>`;
    },
  });
  $$('[data-open="resume"]').forEach((b) => b.addEventListener('click', openResume));
  $$('[data-open="how"]').forEach((b) => b.addEventListener('click', openHow));

  // Contact
  $('#contactEmail').addEventListener('click', () => copyText(p.email, 'Email copied'));
  $('#contactForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, status = $('#contactNote'), id = content.settings?.formspreeId;
    if (f._gotcha.value) return;
    const data = { name: f.name.value.trim(), email: f.email.value.trim(), message: f.message.value.trim() };
    if (!data.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) || !data.message) { status.textContent = 'Please fill in every field with a valid email.'; return; }
    const btn = $('button[type="submit"]', f);
    const fail = () => {
      status.innerHTML = `Couldn't send right now. <button type="button" class="linkish" id="contactCopy">Copy my email</button> and write to me directly.`;
      $('#contactCopy').addEventListener('click', () => copyText(p.email, 'Email copied'));
    };
    if (!id) return fail();
    status.textContent = 'Sending…'; btn.disabled = true;
    try {
      // Formspree uses the "email" field as Reply-To, so replying answers the visitor.
      const r = await fetch(`https://formspree.io/f/${encodeURIComponent(id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ ...data, _subject: `Portfolio message from ${data.name}` }) });
      if (!r.ok) throw new Error();
      f.reset(); status.textContent = 'Sent. Thank you!'; toast('Message sent');
    } catch { fail(); } finally { btn.disabled = false; }
  });

  // Theme
  $('#themeBtn').addEventListener('click', () => setTheme(root.dataset.theme === 'light' ? 'dark' : 'light'));

  // Nova
  let nova = null;
  const S = {
    content, refs, openResume,
    goTo(ref) {
      const el = ref === 'top' ? $('#top') : document.getElementById(ref) || document.getElementById(ref.replace(/^#/, ''));
      if (!el) return;
      if (el.classList.contains('proj') && !el.classList.contains('is-open')) { el.classList.add('is-open'); $('.proj__row', el).setAttribute('aria-expanded', 'true'); }
      el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
      const target = el.querySelector('.xp__what') || el;
      target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash');
    },
  };
  function toggleNova(force) {
    const el = $('#nova');
    const show = force ?? el.hidden;
    if (show && !nova) nova = createNova(el, S);
    el.hidden = !show;
    $('#novaBtn').setAttribute('aria-expanded', show);
    if (show) setTimeout(() => nova.focus(), 50);
  }
  $('#novaBtn').addEventListener('click', () => toggleNova());
  $('#nova').addEventListener('click', (e) => { if (e.target.closest('[data-close-nova]')) toggleNova(false); });

  // Keyboard
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.altKey && e.key.toLowerCase() === 'a') { location.href = 'admin.html'; return; }
    if (e.key === 'Escape') { if (sheet.isOpen) sheet.close(); else if (!$('#nova').hidden) toggleNova(false); }
  });

  // Deep links: #demo/anomaly, #resume, #how
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('demo/')) openDemo(h.slice(5));
  else if (h === 'resume') openResume();
  else if (h === 'how') openHow();
}

main().catch((err) => {
  console.error(err);
  document.getElementById('heroTag').innerHTML = 'Something went wrong loading this page. The <a href="Assets/resume/resume.pdf">resume PDF</a> has everything.';
  document.documentElement.classList.add('ink-off');
});
