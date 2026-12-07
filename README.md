# Arsh Patel · Portfolio

Static site for GitHub Pages. Plain ES modules, no framework, no build step.

The hero is a real-time fluid simulation (stable fluids, WebGL): the name is drawn in ink,
the cursor stirs it, and the page scroll drags it. Below it is a normal scrolling portfolio.

## Structure

```
index.html              page shell
admin.html              hidden owner editor ("Studio"), not linked anywhere
css/site.css            design tokens (dark/light) and all page styles
css/apps.css            styles for the live demos (scoped under .app)
css/admin.css           Studio styles
js/site.js              loads content, renders sections, demo sheet, contact form, Nova drawer
js/ink/fluid.js         WebGL stable-fluids solver (advection, vorticity, pressure solve)
js/ink/hero.js          connects the fluid to the page: title mask, pointer, scroll, section puffs
js/site/nova.js         Nova: BM25 retrieval over the page, cited answers (no external calls)
js/apps/anomaly.js      Anomaly Lab demo (CUSUM, EWMA, Isolation Forest) on synthetic data
js/apps/heart.js        Clinical ML threshold / ROC explorer on simulated scores
js/lab/                 demo engines and a seeded random number generator
js/core/                small shared helpers and icons
js/admin.js             Studio editor (publishes through the GitHub API)
data/content.json       ALL site content lives here
Assets/resume/resume.pdf
Assets/images/profile.jpg
```

## Edit content

Option A: open `/admin.html` on the live site (or press **Ctrl+Shift+Alt+A** on the page),
sign in with a fine-grained GitHub token (Contents: read & write, this repo only), edit, click **Publish**.

Option B: edit `data/content.json` directly and commit.

A project shows a "Run" button when its `app` field is `anomaly` or `heart`.

## Run locally

```
python -m http.server 5501
```
then open http://localhost:5501 (opening index.html as a file won't load the JSON).

## Contact form

The form posts straight to Formspree, so it never opens the visitor's email app. Messages arrive in your
inbox with the visitor's address as Reply-To. Create a free form at formspree.io and paste its ID into
Studio → Settings (or `settings.formspreeId`). Without an ID, or if sending fails, the form shows an
error with a "Copy my email" button.

## Accessibility and fallbacks

- The name is real, selectable text; the ink is drawn behind it from its glyph shapes.
- Without WebGL the page shows the plain heading; with reduced motion the ink stays still.
- Data in the demos is synthetic. No employer or plant data is used.
