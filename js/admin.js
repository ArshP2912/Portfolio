// Studio: owner-only content editor.
// Security model: this page is public HTML, but every write goes through the
// GitHub API with the owner's token. Without a valid token nothing can change.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const API = 'https://api.github.com';
const PATH = 'data/content.json';

let auth = null;          // { repo, branch, token } or null in offline mode
let data = null;
let sha = null;
let dirty = false;
let tab = 'profile';

/* ---------- Field schemas ---------- */
// type: text | textarea | lines (array, one per line) | csv (array, comma separated) | bool | json
const SCHEMAS = {
  experience: {
    title: (x) => `${x.role || 'New role'} · ${x.company || ''}`, sub: (x) => x.dates,
    blank: { role: '', company: '', location: '', dates: '', current: false, points: [], tags: [] },
    fields: [['role', 'Role'], ['company', 'Company'], ['location', 'Location'], ['dates', 'Dates (e.g. Jul 2026 – Present)'],
      ['current', 'Current role', 'bool'], ['points', 'Bullet points (one per line)', 'lines', 'full'], ['tags', 'Tags (comma separated)', 'csv', 'full']],
  },
  projects: {
    title: (x) => x.title || 'New project', sub: (x) => `${x.category || ''}${x.featured ? ' · featured' : ''}`,
    blank: { id: '', title: '', subtitle: '', dates: '', category: 'AI', featured: false, summary: '', points: [], metrics: [], tags: [], links: [] },
    fields: [['title', 'Title'], ['subtitle', 'Subtitle'], ['id', 'ID (short, unique, no spaces)'], ['dates', 'Dates'], ['category', 'Category (used for filters)'],
      ['featured', 'Featured (shown large with workflow)', 'bool'], ['summary', 'Summary', 'textarea', 'full'], ['points', 'Detail bullets (one per line)', 'lines', 'full'],
      ['app', 'Live demo shown with this project: anomaly or heart (leave blank for none)'],
      ['pipeline', 'Workflow steps, optional (one per line)', 'lines', 'full'], ['tags', 'Tags (comma separated)', 'csv', 'full'],
      ['metrics', 'Metrics (one per line: value | label)', 'pairs:value:label', 'full'], ['links', 'Links (one per line: label | url)', 'pairs:label:url', 'full']],
  },
  skills: {
    title: (x) => x.group || 'New group', sub: (x) => `${(x.items || []).length} skills`,
    blank: { group: '', items: [] },
    fields: [['group', 'Group name', 'text', 'full'], ['items', 'Skills (one per line)', 'lines', 'full']],
  },
  education: {
    title: (x) => x.degree || 'New degree', sub: (x) => x.dates,
    blank: { degree: '', school: '', location: '', dates: '', gpa: '', coursework: [] },
    fields: [['degree', 'Degree'], ['school', 'School'], ['location', 'Location'], ['dates', 'Dates'], ['gpa', 'GPA'], ['coursework', 'Coursework (one per line)', 'lines', 'full']],
  },
  certifications: {
    title: (x) => x.title || 'New certification', sub: (x) => x.issuer,
    blank: { issuer: '', title: '', dates: '', note: '' },
    fields: [['title', 'Title'], ['issuer', 'Issuer'], ['dates', 'Dates'], ['note', 'Short description', 'textarea', 'full']],
  },
  stats: {
    title: (x) => `${x.value}${x.suffix || ''}`, sub: (x) => x.label,
    blank: { value: 0, decimals: 0, suffix: '', label: '' },
    fields: [['value', 'Number', 'number'], ['decimals', 'Decimal places', 'number'], ['suffix', 'Suffix (e.g. %, +, -step)'], ['label', 'Label']],
  },
};
const PROFILE_FIELDS = [['name', 'Name'], ['initials', 'Initials'], ['status', 'Status line (hero pill)', 'text', 'full'], ['tagline', 'Tagline', 'textarea', 'full'],
  ['roles', 'Rotating roles (one per line)', 'lines', 'full'], ['summary', 'About summary', 'textarea', 'full'], ['location', 'Location'], ['email', 'Email'],
  ['linkedin', 'LinkedIn URL'], ['github', 'GitHub URL'], ['resume', 'Resume path'], ['photo', 'Photo path']];
const SETTINGS_FIELDS = [['formspreeId', 'Formspree form ID (empty = contact form opens visitor\'s email app)', 'text', 'full'], ['githubRepo', 'GitHub repo (owner/repo)'], ['githubBranch', 'Branch']];

const TABS = [['profile', 'Profile'], ['experience', 'Experience'], ['projects', 'Projects'], ['skills', 'Skills'], ['education', 'Education'],
  ['certifications', 'Certifications'], ['stats', 'Stats'], ['files', 'Files'], ['settings', 'Settings'], ['raw', 'Raw JSON']];

/* ---------- Helpers ---------- */
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('is-on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('is-on'), 2600);
}
function setDirty(v) { dirty = v; $('#edDirty').textContent = v ? '● unsaved changes' : ''; }
const b64encode = (str) => btoa(unescape(encodeURIComponent(str)));
const b64decode = (b) => decodeURIComponent(escape(atob(b.replace(/\n/g, ''))));

async function gh(path, opts = {}) {
  const r = await fetch(API + path, {
    ...opts,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${auth.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
  });
  if (!r.ok) {
    let m = r.status + ''; try { m += ' ' + (await r.json()).message; } catch {}
    throw new Error(m);
  }
  return r.status === 204 ? null : r.json();
}

/* ---------- Field rendering ---------- */
function fieldHTML(obj, [key, label, type = 'text', cls = ''], path) {
  const id = `f-${path}-${key}`.replace(/[^a-z0-9-]/gi, '-');
  const v = obj[key];
  let input;
  if (type === 'textarea') input = `<textarea id="${id}">${esc(v)}</textarea>`;
  else if (type === 'lines') input = `<textarea id="${id}">${esc((v || []).join('\n'))}</textarea>`;
  else if (type === 'csv') input = `<input id="${id}" type="text" value="${esc((v || []).join(', '))}" />`;
  else if (type === 'bool') return `<label class="ed-field check ${cls}"><input id="${id}" type="checkbox" data-k="${key}" data-t="bool" ${v ? 'checked' : ''}/> ${esc(label)}</label>`;
  else if (type === 'number') input = `<input id="${id}" type="number" step="any" value="${esc(v)}" />`;
  else if (type.startsWith('pairs')) {
    const [, a, b] = type.split(':');
    input = `<textarea id="${id}">${esc((v || []).map((x) => `${x[a]} | ${x[b]}`).join('\n'))}</textarea>`;
  } else input = `<input id="${id}" type="text" value="${esc(v)}" />`;
  return `<label class="ed-field ${cls}" for="${id}">${esc(label)}${input.replace(/id="/, `data-k="${key}" data-t="${type}" id="`)}</label>`;
}

function readField(el) {
  const t = el.dataset.t;
  if (t === 'bool') return el.checked;
  if (t === 'number') return el.value === '' ? 0 : Number(el.value);
  if (t === 'lines') return el.value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (t === 'csv') return el.value.split(',').map((s) => s.trim()).filter(Boolean);
  if (t.startsWith('pairs')) {
    const [, a, b] = t.split(':');
    return el.value.split('\n').map((l) => l.split('|').map((s) => s.trim())).filter((p) => p[0]).map((p) => ({ [a]: p[0], [b]: p.slice(1).join('|') || '' }));
  }
  return el.value;
}

function bindFields(container, obj, onChange) {
  $$('[data-k]', container).forEach((el) => {
    el.addEventListener('input', () => {
      const val = readField(el);
      if (el.dataset.t === 'lines' || el.dataset.t === 'csv' || el.dataset.t.startsWith('pairs')) {
        if (val.length) obj[el.dataset.k] = val; else if (el.dataset.k === 'pipeline') delete obj[el.dataset.k]; else obj[el.dataset.k] = val;
      } else obj[el.dataset.k] = val;
      setDirty(true); onChange && onChange();
    });
  });
}

/* ---------- Tabs ---------- */
function renderTabs() {
  $('#edTabs').innerHTML = TABS.map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'is-active' : ''}">${l}</button>`).join('');
  $$('#edTabs button').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; render(); }));
}

function render() {
  renderTabs();
  const main = $('#edMain');
  if (tab === 'profile' || tab === 'settings') {
    const obj = tab === 'profile' ? data.profile : (data.settings ||= {});
    const fields = tab === 'profile' ? PROFILE_FIELDS : SETTINGS_FIELDS;
    main.innerHTML = `<h2>${tab === 'profile' ? 'Profile' : 'Settings'}</h2><p class="ed-hint">${tab === 'profile' ? 'Hero, about and contact details.' : 'Site-wide options.'}</p>
      <div class="ed-grid">${fields.map((f) => fieldHTML(obj, f, tab)).join('')}</div>`;
    bindFields(main, obj);
  } else if (SCHEMAS[tab]) {
    renderList(main, tab);
  } else if (tab === 'files') {
    renderFiles(main);
  } else if (tab === 'raw') {
    main.innerHTML = `<h2>Raw JSON</h2><p class="ed-hint">Advanced. Edits apply when the JSON is valid.</p>
      <textarea class="ed-raw ed-field" id="raw" spellcheck="false">${esc(JSON.stringify(data, null, 2))}</textarea><p class="mono ed-hint" id="rawState"></p>`;
    $('#raw').addEventListener('input', (e) => {
      try { data = JSON.parse(e.target.value); setDirty(true); $('#rawState').textContent = '✓ valid'; }
      catch (err) { $('#rawState').textContent = '✗ ' + err.message; }
    });
  }
}

function renderList(main, key) {
  const s = SCHEMAS[key];
  const list = (data[key] ||= []);
  main.innerHTML = `<h2>${TABS.find((t) => t[0] === key)[1]}</h2><p class="ed-hint">Shown on the site in this order. Use ↑ ↓ to reorder.</p>
    <div id="list"></div><button class="ed-add" id="addItem">+ Add ${key === 'skills' ? 'skill group' : key.replace(/s$/, '')}</button>`;
  const wrap = $('#list', main);
  list.forEach((item, i) => {
    const d = document.createElement('details');
    d.className = 'ed-item';
    d.innerHTML = `<summary><strong>${esc(s.title(item))}</strong><small>${esc(s.sub(item) || '')}</small>
      <span class="ed-item__tools"><button data-a="up" title="Move up">↑</button><button data-a="down" title="Move down">↓</button><button data-a="del" class="danger" title="Delete">✕</button></span></summary>
      <div class="ed-item__body ed-grid">${s.fields.map((f) => fieldHTML(item, f, `${key}-${i}`)).join('')}</div>`;
    bindFields(d, item, () => { $('summary strong', d).textContent = s.title(item); $('summary small', d).textContent = s.sub(item) || ''; });
    $$('[data-a]', d).forEach((b) => b.addEventListener('click', (e) => {
      e.preventDefault();
      const a = b.dataset.a;
      if (a === 'del') { if (!confirm(`Delete "${s.title(item)}"?`)) return; list.splice(i, 1); }
      if (a === 'up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      if (a === 'down' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      setDirty(true); renderList(main, key);
    }));
    wrap.appendChild(d);
  });
  $('#addItem').addEventListener('click', () => {
    list.push(structuredClone(s.blank)); setDirty(true); renderList(main, key);
    const last = $$('.ed-item', main).pop(); last.open = true; last.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

function renderFiles(main) {
  main.innerHTML = `<h2>Files</h2><p class="ed-hint">${auth ? 'Uploads commit straight to the repository.' : 'Sign in with a token to upload files.'}</p>
    <div class="ed-upload"><span>Resume PDF → <code>${esc(data.profile.resume)}</code></span><input type="file" accept="application/pdf" id="upResume" ${auth ? '' : 'disabled'} /></div>
    <div class="ed-upload"><span>Profile photo → <code>${esc(data.profile.photo)}</code></span><input type="file" accept="image/jpeg,image/png,image/webp" id="upPhoto" ${auth ? '' : 'disabled'} /></div>`;
  const hook = (id, path) => $(id).addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 8 * 1024 * 1024) return toast('File too large (max 8 MB)');
    try {
      toast('Uploading…');
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      let fileSha;
      try { fileSha = (await gh(`/repos/${auth.repo}/contents/${path}?ref=${auth.branch}`)).sha; } catch {}
      await gh(`/repos/${auth.repo}/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: `Update ${path} via Studio`, content: btoa(bin), branch: auth.branch, ...(fileSha ? { sha: fileSha } : {}) }) });
      toast('Uploaded ✓ Live in about a minute');
    } catch (err) { toast('Upload failed: ' + err.message); }
  });
  if (auth) { hook('#upResume', data.profile.resume); hook('#upPhoto', data.profile.photo); }
}

/* ---------- Actions ---------- */
async function publish() {
  if (!auth) return toast('Offline mode: use Download JSON, then commit data/content.json yourself.');
  const btn = $('#btnPublish span');
  btn.textContent = 'Publishing…';
  try {
    // Refresh sha in case the file changed elsewhere
    try { sha = (await gh(`/repos/${auth.repo}/contents/${PATH}?ref=${auth.branch}`)).sha; } catch {}
    const res = await gh(`/repos/${auth.repo}/contents/${PATH}`, {
      method: 'PUT',
      body: JSON.stringify({ message: 'Update portfolio content via Studio', content: b64encode(JSON.stringify(data, null, 2) + '\n'), branch: auth.branch, sha }),
    });
    sha = res.content.sha; setDirty(false);
    toast('Published ✓ GitHub Pages updates in about a minute');
  } catch (err) { toast('Publish failed: ' + err.message); }
  finally { btn.textContent = 'Publish'; }
}

function download() {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'content.json' });
  a.click(); URL.revokeObjectURL(a.href);
}

function preview() {
  try { localStorage.setItem('ap-draft', JSON.stringify(data)); } catch { return toast('Could not store draft'); }
  window.open('./?preview=1', '_blank');
}

/* ---------- Boot ---------- */
async function enter() {
  if (auth) {
    const file = await gh(`/repos/${auth.repo}/contents/${PATH}?ref=${encodeURIComponent(auth.branch)}`);
    sha = file.sha;
    data = JSON.parse(b64decode(file.content));
  } else {
    data = await (await fetch(PATH, { cache: 'no-cache' })).json();
  }
  $('#gate').hidden = true; $('#editor').hidden = false;
  $('#edMode').textContent = auth ? `${auth.repo}@${auth.branch}` : 'offline · download to save';
  $('#btnPublish').disabled = !auth;
  render();
}

async function init() {
  let defaults = { githubRepo: 'arshp2912/Portfolio', githubBranch: 'main' };
  try { defaults = { ...defaults, ...(await (await fetch(PATH, { cache: 'no-cache' })).json()).settings }; } catch {}
  $('#gRepo').value = defaults.githubRepo; $('#gBranch').value = defaults.githubBranch;

  const saved = sessionStorage.getItem('ap-auth') || localStorage.getItem('ap-auth');
  if (saved) { try { auth = JSON.parse(saved); await enter(); return; } catch { auth = null; sessionStorage.removeItem('ap-auth'); localStorage.removeItem('ap-auth'); } }

  $('#gateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#gateErr').textContent = ''; $('#gateBtn').textContent = 'Checking…';
    auth = { repo: $('#gRepo').value.trim(), branch: $('#gBranch').value.trim(), token: $('#gToken').value.trim() };
    try {
      const repo = await gh(`/repos/${auth.repo}`);
      if (!repo.permissions || !repo.permissions.push) throw new Error('This token cannot write to that repository.');
      (($('#gRemember').checked) ? localStorage : sessionStorage).setItem('ap-auth', JSON.stringify(auth));
      $('#gToken').value = '';
      await enter();
    } catch (err) {
      auth = null;
      $('#gateErr').textContent = /401|Bad credentials/.test(err.message) ? 'Token rejected by GitHub.' : err.message;
    } finally { $('#gateBtn').textContent = 'Unlock'; }
  });
  $('#offlineBtn').addEventListener('click', () => { auth = null; enter().catch((e) => toast(e.message)); });
}

$('#btnPublish').addEventListener('click', publish);
$('#btnDownload').addEventListener('click', download);
$('#btnPreview').addEventListener('click', preview);
$('#btnLogout').addEventListener('click', () => {
  if (dirty && !confirm('Discard unsaved changes?')) return;
  sessionStorage.removeItem('ap-auth'); localStorage.removeItem('ap-auth'); location.reload();
});
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); auth ? publish() : download(); } });

init();
