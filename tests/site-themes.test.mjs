// Seasonal & holiday themes: the resolution rules and the Theme Management API (Automatic / Standard mode).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, newDataDir, removeDir, client } from './lib/server.mjs';
import { resolveSiteTheme, isActiveOn, todayIn, BUILTIN_THEMES, SITE_THEME_DEFAULTS } from '../server/site-themes.mjs';

const T = BUILTIN_THEMES.map((t) => ({ id: t.id, name: t.name, type: t.type, enabled: true, priority: t.priority, startsOn: t.starts_on, endsOn: t.ends_on, recurring: !!t.recurring, accent: t.accent, accent2: t.accent2, decoration: t.decoration }));
const auto = (extra = {}) => ({ ...SITE_THEME_DEFAULTS, mode: 'automatic', ...extra });
const pick = (settings, day, themes = T) => resolveSiteTheme(themes, settings, day).theme?.id ?? null;

test('date windows: recurring windows repeat every year and may wrap over New Year', () => {
  const ny = T.find((t) => t.id === 'new-year');
  for (const d of ['2030-12-25', '2031-01-01', '2031-01-07']) assert.ok(isActiveOn(ny, d), d);
  for (const d of ['2030-12-24', '2031-01-08', '2031-06-01']) assert.ok(!isActiveOn(ny, d), d);
  const ramadan = T.find((t) => t.id === 'ramadan');
  assert.ok(isActiveOn(ramadan, '2027-02-20')); assert.ok(!isActiveOn(ramadan, '2028-02-20'), 'lunar dates do not repeat');
  assert.ok(isActiveOn(T.find((t) => t.id === 'winter'), '2028-02-29'), 'leap day is still winter');
  assert.match(todayIn(new Date('2026-12-31T20:00:00Z')), /^2027-01-01$/, 'today is counted in Uzbekistan time');
});

test('resolution: automatic picks by priority, standard always wins, manual overrides, expiry falls back', () => {
  // 1. automatic ON → holiday theme (Navruz beats Spring; New Year beats Christmas and Winter)
  assert.equal(pick(auto(), '2027-03-21'), 'navruz');
  assert.equal(pick(auto(), '2026-12-25'), 'new-year');
  assert.equal(pick(auto(), '2026-12-21'), 'christmas');
  assert.equal(pick(auto(), '2026-12-10'), 'winter');
  assert.equal(pick(auto(), '2027-09-01'), 'independence-day');
  assert.equal(pick(auto(), '2027-03-11'), 'eid-al-fitr', 'Eid outranks Navruz-free spring');
  // 2. automatic OFF (Standard mode) → no seasonal change at all, even with a manual theme
  assert.equal(pick({ ...SITE_THEME_DEFAULTS }, '2027-03-21'), null);
  assert.equal(pick(auto({ mode: 'standard', manual: { id: 'navruz', until: null } }), '2027-03-21'), null);
  // detection off → nothing automatic; seasonal effects off → seasons skipped, holidays still shown
  assert.equal(pick(auto({ detection: false }), '2027-03-21'), null);
  assert.equal(pick(auto({ seasonalEffects: false }), '2026-12-10'), null);
  assert.equal(pick(auto({ seasonalEffects: false }), '2026-12-25'), 'new-year');
  // priority is the administrator's: raise Christmas above New Year
  assert.equal(pick(auto(), '2026-12-25', T.map((t) => (t.id === 'christmas' ? { ...t, priority: 99 } : t))), 'christmas');
  // 4. manual activation overrides detection
  assert.equal(pick(auto({ manual: { id: 'navruz', until: null } }), '2026-12-25'), 'navruz');
  // 5. manual expired → automatic result; manual expired and detection off → Standard
  assert.equal(pick(auto({ manual: { id: 'navruz', until: '2026-12-24' } }), '2026-12-25'), 'new-year');
  assert.equal(pick(auto({ manual: { id: 'navruz', until: '2026-12-25' } }), '2026-12-25'), 'navruz', 'the end date is inclusive');
  assert.equal(pick(auto({ detection: false, manual: { id: 'navruz', until: '2026-12-24' } }), '2026-12-25'), null);
  // a disabled theme is never shown, not even manually
  assert.equal(pick(auto({ manual: { id: 'navruz', until: null } }), '2026-12-25', T.map((t) => (t.id === 'navruz' ? { ...t, enabled: false } : t))), 'new-year');
});

let dir, srv, admin, anon;
before(async () => { dir = newDataDir(); srv = await startServer(dir); admin = client(srv.base); anon = client(srv.base); assert.equal((await admin.login()).status, 200); });
after(async () => { await srv?.stop(); removeDir(dir); });

const pub = async () => (await anon.get('/api/public/site-theme')).json;

test('Theme Management API: modes, manual activation, switches, custom themes, persistence', async () => {
  // only administrators
  for (const [m, p] of [['GET', '/api/admin/site-themes'], ['PUT', '/api/admin/site-themes/settings'], ['POST', '/api/admin/site-themes/activate'], ['POST', '/api/admin/site-themes/reset'], ['POST', '/api/admin/site-themes'], ['DELETE', '/api/admin/site-themes/navruz?confirm=navruz']]) {
    assert.equal((await anon.call(m, p, { body: m === 'GET' || m === 'DELETE' ? undefined : { mode: 'automatic' }, noCookie: true })).status, 401, `${m} ${p}`);
  }
  // default: Standard theme, all built-in themes listed
  let o = (await admin.get('/api/admin/site-themes')).json;
  assert.equal(o.settings.mode, 'standard'); assert.equal(o.active.theme, null);
  for (const id of ['new-year', 'christmas', 'navruz', 'ramadan', 'eid-al-fitr', 'eid-al-adha', 'independence-day', 'winter', 'spring', 'summer', 'autumn']) assert.ok(o.themes.some((t) => t.id === id), id);
  assert.equal((await pub()).theme, null);

  // a custom theme that covers today with the top priority
  const today = o.today;
  assert.equal((await admin.post('/api/admin/site-themes', { name: 'Bad', startsOn: '2027-02-30', endsOn: today, priority: 500, accent: 'red', accent2: '#ffffff', decoration: 'fireworks' })).status, 400);
  const created = await admin.post('/api/admin/site-themes', { name: 'Chess Week <b>', type: 'custom', startsOn: today, endsOn: today, recurring: false, priority: 100, accent: '#123456', accent2: '#ABCDEF', decoration: 'confetti' });
  assert.equal(created.status, 201, created.text);
  const cid = created.json.id; assert.equal(created.json.themes.find((t) => t.id === cid).name, 'Chess Week b');

  // Standard mode: still no theme
  assert.equal((await pub()).theme, null);
  // 1. Automatic ON → today's highest-priority theme is shown on the public site immediately
  o = (await admin.put('/api/admin/site-themes/settings', { mode: 'automatic' })).json;
  assert.equal(o.active.theme, cid); assert.equal(o.active.reason, 'automatic');
  let p = await pub(); assert.equal(p.theme.id, cid); assert.equal(p.theme.accent2, '#abcdef'); assert.equal(p.decorations, true);
  // 4. manual activation overrides
  assert.equal((await admin.post('/api/admin/site-themes/activate', { id: 'navruz', until: 'soon' })).status, 400);
  o = (await admin.post('/api/admin/site-themes/activate', { id: 'navruz' })).json;
  assert.deepEqual(o.active, { theme: 'navruz', reason: 'manual' }); assert.equal((await pub()).theme.id, 'navruz');
  // 5. manual expired yesterday → automatic choice again
  const yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
  o = (await admin.post('/api/admin/site-themes/activate', { id: 'navruz', until: yesterday })).json;
  assert.deepEqual(o.active, { theme: cid, reason: 'automatic' });
  // disable current (manual cleared already → disables the automatic one), then enable it back
  o = (await admin.post('/api/admin/site-themes/disable-current', {})).json;
  assert.equal(o.themes.find((t) => t.id === cid).enabled, false); assert.notEqual(o.active.theme, cid);
  o = (await admin.put(`/api/admin/site-themes/${cid}`, { enabled: true })).json; assert.equal(o.active.theme, cid);
  // 6. decorations / animations switches reach the public site
  await admin.put('/api/admin/site-themes/settings', { holidayDecorations: false, animations: false });
  p = await pub(); assert.equal(p.decorations, false); assert.equal(p.animations, false); assert.equal(p.theme.id, cid, 'the colour theme stays, only decorations go');
  assert.equal((await admin.put('/api/admin/site-themes/settings', { animations: 'yes' })).status, 400);
  // preview of any theme
  p = (await anon.get('/api/public/site-theme?preview=autumn')).json; assert.equal(p.theme.id, 'autumn'); assert.equal(p.preview, true);
  // edit a built-in theme: priority and dates; its type cannot change; it cannot be deleted
  const nav = o.themes.find((t) => t.id === 'navruz');
  o = (await admin.put('/api/admin/site-themes/navruz', { ...nav, priority: 100, type: 'season' })).json;
  assert.equal(o.themes.find((t) => t.id === 'navruz').priority, 100); assert.equal(o.themes.find((t) => t.id === 'navruz').type, 'holiday');
  assert.equal((await admin.del('/api/admin/site-themes/navruz?confirm=navruz')).status, 400);
  // 3. Standard mode → original design everywhere
  o = (await admin.put('/api/admin/site-themes/settings', { mode: 'standard' })).json;
  assert.equal(o.active.theme, null); assert.equal((await pub()).theme, null);
  await admin.put('/api/admin/site-themes/settings', { mode: 'automatic' });

  // 8. server restart → everything is still there
  await srv.stop();
  srv = await startServer(dir); admin = client(srv.base); anon = client(srv.base); assert.equal((await admin.login()).status, 200);
  o = (await admin.get('/api/admin/site-themes')).json;
  assert.equal(o.settings.mode, 'automatic'); assert.equal(o.settings.holidayDecorations, false); assert.equal(o.themes.find((t) => t.id === 'navruz').priority, 100);
  assert.equal(o.active.theme, cid); assert.equal((await pub()).theme.id, cid);

  // delete the custom theme (needs confirmation), then reset to defaults
  assert.equal((await admin.del(`/api/admin/site-themes/${cid}`)).status, 400);
  o = (await admin.del(`/api/admin/site-themes/${cid}?confirm=${cid}`)).json; assert.ok(!o.themes.some((t) => t.id === cid));
  o = (await admin.post('/api/admin/site-themes/reset', {})).json;
  assert.deepEqual(o.settings, { ...SITE_THEME_DEFAULTS }); assert.equal(o.themes.find((t) => t.id === 'navruz').priority, 90);
  const audit = (await admin.get('/api/admin/audit?pageSize=100')).json;
  assert.ok(JSON.stringify(audit).includes('sitetheme.activate'), 'changes are audited');
});
