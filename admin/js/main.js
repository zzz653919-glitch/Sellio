// Admin shell: sign-in, sidebar layout, hash router. Authorisation is enforced by the server on every API call;
// hiding menu entries here is only a convenience.
import { h, clear, icon, logoMark, $, tr } from './dom.js';
import { initAdminLanguage, languageSwitcher } from './i18n.js';
import { get, post, session, can, onUnauthorized } from './api.js';
import { toast, confirmDialog, loadingState, errorState } from './ui.js';

const root = document.getElementById('root');

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', perm: 'dashboard:read' },
  { sec: 'Content' },
  { id: 'lessons', label: 'Lessons', icon: 'book', perm: 'content:read' },
  { id: 'puzzles', label: 'Puzzles', icon: 'puzzle', perm: 'content:read' },
  { id: 'themes', label: 'Themes', icon: 'palette', perm: 'themes:read' },
  { id: 'translations', label: 'Translations', icon: 'globe', perm: 'content:read' },
  { id: 'news', label: 'News', icon: 'log', perm: 'content:read' },
  { id: 'tournaments', label: 'Tournaments', icon: 'chess', perm: 'content:read' },
  { sec: 'Chess World' },
  { id: 'world-events', label: 'World tournaments', icon: 'chess', perm: 'content:read' },
  { id: 'world-games', label: 'Games', icon: 'book', perm: 'content:read' },
  { id: 'world-broadcasts', label: 'Broadcasts', icon: 'play', perm: 'content:read' },
  { id: 'world-players', label: 'Grandmasters', icon: 'users', perm: 'content:read' },
  { id: 'world-sources', label: 'News sources', icon: 'globe', perm: 'content:read' },
  { sec: 'Community' },
  { id: 'players', label: 'Players', icon: 'users', perm: 'players:read' },
  { id: 'reports', label: 'Reports', icon: 'alert', perm: 'players:read' },
  { sec: 'Site' },
  { id: 'site-themes', label: 'Theme Management', icon: 'palette', perm: 'themes:read' },
  { id: 'settings', label: 'Chess settings', icon: 'gear', perm: 'settings:read' },
  { id: 'users', label: 'Statistics', icon: 'users', perm: 'dashboard:read' },
  { sec: 'Administration' },
  { id: 'audit', label: 'Audit log', icon: 'log', perm: 'audit:read' },
  { id: 'admins', label: 'Admin access', icon: 'shield', perm: 'admins:manage' },
];
const VIEWS = {
  dashboard: () => import('./views/dashboard.js'), lessons: () => import('./views/lessons.js'), puzzles: () => import('./views/puzzles.js'),
  themes: () => import('./views/themes.js'), 'site-themes': () => import('./views/site-themes.js'), translations: () => import('./views/translations.js'), news: () => import('./views/news.js'), 'world-events': () => import('./views/world-events.js'), 'world-games': () => import('./views/world-games.js'), 'world-broadcasts': () => import('./views/world-broadcasts.js'), 'world-players': () => import('./views/world-players.js'), 'world-sources': () => import('./views/world-sources.js'), tournaments: () => import('./views/tournaments.js'), players: () => import('./views/players.js'), reports: () => import('./views/reports.js'), settings: () => import('./views/settings.js'), users: () => import('./views/users.js'),
  audit: () => import('./views/audit.js'), admins: () => import('./views/admins.js'), account: () => import('./views/account.js'),
};
const TITLES = { 'site-themes': 'Theme Management', 'world-events': 'World tournaments', 'world-games': 'Games', 'world-broadcasts': 'Broadcasts', 'world-players': 'Grandmasters', 'world-sources': 'News sources', dashboard: 'Dashboard', lessons: 'Lessons', puzzles: 'Puzzles', themes: 'Themes', translations: 'Translations', news: 'News', tournaments: 'Tournaments', players: 'Players', reports: 'Reports', settings: 'Chess settings', users: 'Statistics', audit: 'Audit log', admins: 'Admin access', account: 'My account' };

let cleanup = null, guard = null, token = 0, prevHash = '', shell = null;
// phones/small tablets: the sidebar is a drawer (Escape, the scrim, a link or growing past 900px closes it)
function setDrawer(open) {
  if (!shell) return;
  shell.classList.toggle('drawer', open);
  shell.querySelector('.burger')?.setAttribute('aria-expanded', String(open));
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && shell?.classList.contains('drawer')) { setDrawer(false); shell.querySelector('.burger')?.focus(); } });
matchMedia('(min-width: 901px)').addEventListener('change', (e) => { if (e.matches) setDrawer(false); });

export const navigate = (path) => { location.hash = path; };
export const setGuard = (fn) => { guard = fn; };

// ---------------------------------------------------------------------------------------------------- login
// Administrators sign in with Google. The server lets in exactly one account (the verified ADMIN_EMAIL) and reports
// the outcome back here as ?auth=<reason>. Nothing on this page decides who is an administrator.
const AUTH_MESSAGES = {
  denied: ['bad', 'Access denied', 'This Google account is not authorized to use the admin panel. Sign in with the administrator account, or return to the main site.'],
  cancelled: ['warn', 'Sign-in cancelled', 'You cancelled the Google sign-in. Try again when you are ready.'],
  invalid_state: ['warn', 'Sign-in expired', 'The sign-in request expired or was already used. Please try again.'],
  unverified: ['bad', 'E-mail not verified', 'Google has not verified the e-mail address of this account.'],
  busy: ['warn', 'Too many attempts', 'Too many sign-in attempts from this network. Wait a few minutes and try again.'],
  not_configured: ['warn', 'Sign-in is not configured', 'Admin sign-in is not configured on this server yet.'],
  error: ['bad', 'Sign-in failed', 'Google sign-in could not be completed. Please try again.'],
  ended: ['warn', 'Session ended', 'Your session has ended. Please sign in again.'],
};
function takeAuthResult() {
  const params = new URLSearchParams(location.search);
  const reason = params.get('auth');
  if (reason) history.replaceState(null, '', location.pathname + location.hash); // keep the address bar clean
  return reason && AUTH_MESSAGES[reason] ? reason : null;
}
function googleMark() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 48 48'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18'); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>'; // constant markup
  return svg;
}
// After Google sign-in the server returns to #/dashboard; reopen the page the visitor originally asked for.
function restoreRequestedPage() {
  let back = null;
  try { back = sessionStorage.getItem('rookery-admin:return'); sessionStorage.removeItem('rookery-admin:return'); } catch { /* ignore */ }
  if (back && /^#\/[\w/-]*$/.test(back)) history.replaceState(null, '', location.pathname + back);
  else if (!location.hash || location.hash === '#/login') history.replaceState(null, '', location.pathname + '#/dashboard');
}
function renderLogin(info = {}, reason = null) {
  cleanup?.(); cleanup = null; guard = null;
  clear(root);
  const msg = reason ? AUTH_MESSAGES[reason] : null;
  const notConfigured = info.configured === false;
  const signIn = notConfigured ? null : h('a', { class: 'btn primary google-btn', href: '/api/admin/oauth/google/start', style: { width: '100%', justifyContent: 'center' }, onclick: (e) => { try { if (location.hash && location.hash !== '#/login') sessionStorage.setItem('rookery-admin:return', location.hash); } catch { /* ignore */ } e.currentTarget.classList.add('busy'); e.currentTarget.lastChild.textContent = tr('Redirecting to Google…'); } },
    h('span', { class: 'g-mark' }, googleMark()), h('span', null, 'Sign in with Google'));
  root.appendChild(h('div', { class: 'login-wrap' }, h('div', { class: 'login-card stack' },
    h('div', { class: 'row spread' }, h('div', { class: 'brand' }, logoMark(), h('div', null, h('div', { class: 'brand-name' }, 'Mateo'), h('div', { class: 'brand-sub' }, 'Admin panel'))), languageSwitcher(h)),
    h('div', null, h('h1', null, reason === 'denied' ? 'Access denied' : 'Sign in'), h('p', { class: 'muted' }, 'Administrators only. Players use the main site.')),
    msg ? h('div', { class: `notice ${msg[0]}`, role: 'alert' }, h('strong', null, tr(msg[1]) + '. '), msg[2]) : null,
    notConfigured ? h('div', { class: 'notice warn' }, h('strong', null, tr('Sign-in is not configured') + '. '), 'Set ADMIN_EMAIL, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server, then restart it. See ADMIN.md.') : null,
    signIn,
    reason === 'denied' ? h('a', { class: 'btn ghost', href: '/', style: { width: '100%', justifyContent: 'center' } }, 'Return to the main site') : null,
    h('p', { class: 'faint small', style: { margin: 0 } }, 'Only the administrator\'s Google account can sign in. Sessions end after a period of inactivity.'))));
}

// ---------------------------------------------------------------------------------------------------- shell
function enterApp() {
  clear(root);
  const collapsed = (() => { try { return localStorage.getItem('rookery-admin:collapsed') === '1'; } catch { return false; } })();
  shell = h('div', { class: 'shell' + (collapsed ? ' collapsed' : '') });
  const nav = h('nav', { class: 'nav', 'aria-label': 'Admin' }, NAV.map((n) => n.sec ? h('div', { class: 'sec' }, n.sec) : (can(n.perm) ? h('a', { href: `#/${n.id}`, dataset: { nav: n.id } }, icon(n.icon), h('span', { class: 't' }, n.label)) : null)));
  const side = h('aside', { class: 'side' },
    h('a', { class: 'brand', href: '#/dashboard', 'aria-label': 'Dashboard' }, logoMark(), h('div', { class: 'bt' }, h('div', { class: 'brand-name' }, 'Mateo'), h('div', { class: 'brand-sub' }, 'Admin panel'))), nav,
    h('div', { class: 'side-foot' },
      h('a', { class: 'btn ghost sm', href: '../', target: '_blank', rel: 'noopener', style: { justifyContent: 'flex-start' } }, icon('play', 16), h('span', { class: 't' }, 'Open player site')),
      h('div', { class: 'side-lang' }, languageSwitcher(h)),
      h('button', { class: 'btn ghost sm collapse-btn', type: 'button', style: { justifyContent: 'flex-start' }, onclick: () => { shell.classList.toggle('collapsed'); try { localStorage.setItem('rookery-admin:collapsed', shell.classList.contains('collapsed') ? '1' : '0'); } catch { /* ignore */ } } }, icon('collapse', 16), h('span', { class: 't' }, 'Collapse menu'))));
  const title = h('h1', { id: 'page-title' }, '');
  const themeBtn = h('button', { class: 'btn ghost icon', type: 'button', 'aria-label': 'Toggle light / dark theme', onclick: toggleTheme }, icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'));
  function toggleTheme() {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t; try { localStorage.setItem('rookery-admin:theme', t); } catch { /* ignore */ }
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#08130e' : '#f4efe2');
    themeBtn.replaceChildren(icon(t === 'dark' ? 'sun' : 'moon'));
    window.dispatchEvent(new CustomEvent('admin-theme'));
  }
  const top = h('header', { class: 'top' },
    h('button', { class: 'btn ghost icon burger', type: 'button', 'aria-label': 'Open menu', 'aria-expanded': 'false', onclick: () => setDrawer(!shell.classList.contains('drawer')) }, icon('menu')),
    title, h('div', { class: 'grow' }), languageSwitcher(h), themeBtn,
    h('a', { class: 'btn sm acct-btn', href: '#/account', title: 'My account' }, icon('users', 16), h('span', { class: 'acct-name' }, session.admin.email || session.admin.username), h('span', { class: 'badge info' }, session.admin.role)),
    h('button', { class: 'btn sm logout-btn', type: 'button', onclick: logout }, icon('logout', 16), h('span', { class: 't' }, 'Sign out')));
  const view = h('main', { class: 'page', id: 'view', tabindex: '-1' });
  shell.append(side, h('div', { class: 'scrim', onclick: () => setDrawer(false) }), h('div', { class: 'main' }, top, view));
  root.appendChild(shell);
  route(true);
}

async function logout() {
  if (guard?.() && !(await confirmDialog({ title: 'Discard unsaved changes?', message: 'You have unsaved changes that will be lost.', ok: 'Sign out anyway', danger: true }))) return;
  try { await post('/api/admin/logout'); } catch { /* already signed out */ }
  session.admin = null; session.csrf = null; session.perms = [];
  location.hash = '#/login';
  renderLogin({}, null);
  toast('You have been signed out.', 'good');
}

function parse() {
  const parts = (location.hash || '#/dashboard').replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || 'dashboard', params: parts.slice(1) };
}

async function route(first = false) {
  if (!session.admin) return;
  const hash = location.hash;
  if (!first && guard?.() && hash !== prevHash) {
    const stay = !(await confirmDialog({ title: 'Discard unsaved changes?', message: 'You have unsaved changes on this page. Leaving now will lose them.', ok: 'Discard and leave', danger: true }));
    if (stay) { history.replaceState(null, '', prevHash || '#/dashboard'); return; }
  }
  guard = null;
  prevHash = hash;
  const { name, params } = parse();
  const my = ++token;
  cleanup?.(); cleanup = null;
  const view = $('#view'); if (!view) return;
  setDrawer(false);
  view.replaceChildren(h('div', { class: 'card' }, loadingState(5)));
  const nav = NAV.find((n) => n.id === name);
  if (!VIEWS[name] || (nav && !can(nav.perm))) { view.replaceChildren(errorState({ message: VIEWS[name] ? 'You do not have access to this section.' : 'That page does not exist.' }, () => navigate('/dashboard'))); $('#page-title').textContent = tr('Not available'); return; }
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
  $('#page-title').textContent = tr(TITLES[name]); document.title = `${tr(TITLES[name])} · Mateo Admin`;
  try {
    const mod = await VIEWS[name]();
    if (my !== token) return;
    const host = h('div');
    view.replaceChildren(host);
    cleanup = (await mod.mount(host, { params, navigate, setGuard, setTitle: (t) => { $('#page-title').textContent = tr(t); } })) || null;
    if (my !== token) { cleanup?.(); cleanup = null; }
    window.scrollTo({ top: 0 });
  } catch (e) { if (my === token) view.replaceChildren(errorState(e, () => route(true))); }
}

window.addEventListener('hashchange', () => { if (session.admin) route(); });
window.addEventListener('beforeunload', (e) => { if (guard?.()) { e.preventDefault(); e.returnValue = ''; } });
onUnauthorized(() => {
  if (!session.admin) return;
  session.admin = null; session.csrf = null; session.perms = [];
  renderLogin({}, 'ended');
});

(async function start() {
  await initAdminLanguage();
  const reason = takeAuthResult();
  try {
    const s = await get('/api/admin/session');
    if (s.authenticated && reason !== 'denied') { session.admin = s.admin; session.perms = s.perms; session.csrf = s.csrf; restoreRequestedPage(); enterApp(); }
    else renderLogin(s, reason);
  } catch (e) { clear(root); root.appendChild(h('div', { class: 'login-wrap' }, h('div', { class: 'login-card' }, errorState(e, () => location.reload())))); }
})();
