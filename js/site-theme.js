// Seasonal & holiday decorations. The administrator decides which theme is active (Theme Management in the admin
// panel); the server tells this page. The player can always choose the Standard design or still decorations in
// Settings. Decorations sit behind the page content and never take clicks, so the board and every control work as before.
import { store } from './store.js';
import { remote } from './content.js';
import { t } from './i18n/core.js';

const POLL_MS = 60000;
const PREVIEW_PARAM = 'site-theme-preview';
let state = null, timer = null;

const previewId = () => { try { return new URLSearchParams(location.search).get(PREVIEW_PARAM); } catch { return null; } };
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const rnd = (a, b) => a + Math.random() * (b - a);

async function fetchState() {
  const id = previewId();
  const q = id ? '?preview=' + encodeURIComponent(id) : '';
  try {
    const r = await fetch('api/public/site-theme' + q, { headers: { accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' });
    if (r.ok) return await r.json();
  } catch { /* offline: keep what we have */ }
  return state;
}

// The theme this player sees: the site's theme unless they chose the Standard design (a preview always shows).
export function visibleTheme(s = state, settings = store.get('settings')) {
  if (!s?.theme) return null;
  if (s.preview) return s.theme;
  return settings.siteTheme === 'standard' ? null : s.theme;
}

function particles(kind, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const el = document.createElement('i');
    el.className = 'sd sd-' + kind + (i % 3 === 0 ? ' alt' : '');
    el.style.left = rnd(0, 100).toFixed(2) + '%';
    el.style.setProperty('--d', rnd(9, 18).toFixed(1) + 's');
    el.style.setProperty('--delay', (-rnd(0, 18)).toFixed(1) + 's');
    el.style.setProperty('--s', rnd(0.6, 1.25).toFixed(2));
    el.style.setProperty('--x', rnd(-40, 40).toFixed(0) + 'px');
    out.push(el);
  }
  return out;
}

function render() {
  document.getElementById('site-decor')?.remove();
  document.getElementById('site-decor-preview')?.remove();
  const theme = visibleTheme();
  const root = document.documentElement;
  if (!theme) { root.dataset.siteTheme = 'standard'; return; }
  root.dataset.siteTheme = theme.id;
  const settings = store.get('settings');
  const layer = document.createElement('div');
  layer.id = 'site-decor';
  layer.className = 'site-decor' + (state.animations && settings.decorAnimations !== false && !reducedMotion() ? '' : ' still');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.setProperty('--st-accent', theme.accent);
  layer.style.setProperty('--st-accent2', theme.accent2);
  layer.style.setProperty('--st-glow', rgba(theme.accent, 0.22));
  const glow = document.createElement('div'); glow.className = 'sd-glow'; layer.appendChild(glow);
  if (state.decorations && theme.decoration !== 'none') {
    const small = innerWidth < 600;
    const k = theme.decoration;
    if (k === 'lights') { const g = document.createElement('div'); g.className = 'sd-garland'; for (let i = 0; i < (small ? 14 : 28); i++) { const b = document.createElement('b'); b.style.setProperty('--delay', (-rnd(0, 3)).toFixed(2) + 's'); g.appendChild(b); } layer.appendChild(g); layer.append(...particles('snow', small ? 8 : 14)); }
    else if (k === 'sun') { const s = document.createElement('div'); s.className = 'sd-sun'; layer.appendChild(s); layer.append(...particles('sparkle', small ? 5 : 8)); }
    else if (k === 'crescent') { const c = document.createElement('div'); c.className = 'sd-moon'; layer.appendChild(c); for (let i = 0; i < (small ? 10 : 18); i++) { const st = document.createElement('i'); st.className = 'sd-star'; st.style.left = rnd(2, 98).toFixed(1) + '%'; st.style.top = rnd(2, 45).toFixed(1) + '%'; st.style.setProperty('--delay', (-rnd(0, 4)).toFixed(1) + 's'); layer.appendChild(st); } }
    else layer.append(...particles(k === 'tulips' ? 'petals' : k, small ? 12 : 22));
  }
  document.body.prepend(layer);
  if (state.preview) {
    const pill = document.createElement('a');
    pill.id = 'site-decor-preview';
    pill.className = 'site-decor-preview';
    const u = new URL(location.href); u.searchParams.delete(PREVIEW_PARAM);
    pill.href = u.pathname + u.search + u.hash;
    pill.textContent = t('Theme preview: {name}', { name: t(theme.name) }) + ' ✕';
    document.body.appendChild(pill);
  }
}

export async function refreshSiteTheme() {
  const next = await fetchState();
  const changed = JSON.stringify(next) !== JSON.stringify(state);
  state = next;
  if (changed || !document.getElementById('site-decor') !== !visibleTheme()) render();
}

export function startSiteTheme() {
  if (!remote.available && !previewId()) { document.documentElement.dataset.siteTheme = 'standard'; return; } // static hosting: the Standard design
  refreshSiteTheme();
  store.onChange((k) => { if (k === 'settings') render(); });
  const tick = () => { if (document.visibilityState === 'visible') refreshSiteTheme(); };
  timer = setInterval(tick, POLL_MS);
  document.addEventListener('visibilitychange', tick);
  addEventListener('resize', () => { clearTimeout(render.t); render.t = setTimeout(render, 400); });
}
export const stopSiteTheme = () => clearInterval(timer);
