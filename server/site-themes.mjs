// Seasonal & holiday site themes: which decorative theme the player site shows today, and the admin switches that
// control it. The Standard theme (the original Mateo design) is "no theme" and is always the fallback.
import { getDb, getSetting, setSetting, now } from './db.mjs';

export const DECORATIONS = ['snow', 'sparkle', 'lights', 'petals', 'tulips', 'crescent', 'confetti', 'leaves', 'sun', 'none'];
export const THEME_TYPES = ['holiday', 'season', 'custom'];
export const TIMEZONE = 'Asia/Tashkent';
export const SITE_THEME_DEFAULTS = Object.freeze({
  mode: 'standard',           // 'automatic' | 'standard' — Standard always shows the original design
  detection: true,            // automatic mode: pick the theme by today's date
  seasonalEffects: true,      // season themes (winter, spring …) may be picked
  holidayDecorations: true,   // draw the decoration layer (snow, petals …); off = only the colour glow
  animations: true,           // decorations move
  manual: null,               // { id, until: 'YYYY-MM-DD' | null } — overrides automatic detection
});

// Built-in themes. Recurring ones repeat every year; Ramadan and the two Eids follow the lunar calendar, so their
// dates are set for one year and the administrator updates them.
export const BUILTIN_THEMES = [
  { id: 'new-year', name: 'New Year', type: 'holiday', priority: 80, starts_on: '2026-12-25', ends_on: '2027-01-07', recurring: 1, accent: '#c9a54a', accent2: '#f3e2a6', decoration: 'sparkle' },
  { id: 'christmas', name: 'Christmas', type: 'holiday', priority: 70, starts_on: '2026-12-20', ends_on: '2026-12-26', recurring: 1, accent: '#b3383c', accent2: '#e6c86e', decoration: 'lights' },
  { id: 'navruz', name: 'Navruz', type: 'holiday', priority: 90, starts_on: '2027-03-14', ends_on: '2027-03-24', recurring: 1, accent: '#d9668a', accent2: '#f4c95d', decoration: 'tulips' },
  { id: 'ramadan', name: 'Ramadan', type: 'holiday', priority: 85, starts_on: '2027-02-08', ends_on: '2027-03-09', recurring: 0, accent: '#2f8f83', accent2: '#e6c86e', decoration: 'crescent' },
  { id: 'eid-al-fitr', name: 'Eid al-Fitr', type: 'holiday', priority: 95, starts_on: '2027-03-10', ends_on: '2027-03-12', recurring: 0, accent: '#2f8f83', accent2: '#f3e2a6', decoration: 'crescent' },
  { id: 'eid-al-adha', name: 'Eid al-Adha', type: 'holiday', priority: 95, starts_on: '2027-05-16', ends_on: '2027-05-19', recurring: 0, accent: '#3a7d5c', accent2: '#f3e2a6', decoration: 'crescent' },
  { id: 'independence-day', name: 'Independence Day', type: 'holiday', priority: 90, starts_on: '2027-08-29', ends_on: '2027-09-02', recurring: 1, accent: '#1eb5e9', accent2: '#1eb53a', decoration: 'confetti' },
  { id: 'winter', name: 'Winter', type: 'season', priority: 10, starts_on: '2027-12-01', ends_on: '2028-02-29', recurring: 1, accent: '#7fb4d6', accent2: '#eef4fa', decoration: 'snow' },
  { id: 'spring', name: 'Spring', type: 'season', priority: 10, starts_on: '2027-03-01', ends_on: '2027-05-31', recurring: 1, accent: '#8cc68a', accent2: '#f6c6d6', decoration: 'petals' },
  { id: 'summer', name: 'Summer', type: 'season', priority: 10, starts_on: '2027-06-01', ends_on: '2027-08-31', recurring: 1, accent: '#e0a43a', accent2: '#f6d77a', decoration: 'sun' },
  { id: 'autumn', name: 'Autumn', type: 'season', priority: 10, starts_on: '2027-09-01', ends_on: '2027-11-30', recurring: 1, accent: '#c7702e', accent2: '#e0a043', decoration: 'leaves' },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const validDate = (s) => typeof s === 'string' && DATE_RE.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

// Today's date (YYYY-MM-DD) in Uzbekistan.
export const todayIn = (date = new Date(), timeZone = TIMEZONE) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

export const themeRow = (r) => ({ id: r.id, name: r.name, type: r.type, builtin: !!r.builtin, enabled: !!r.enabled, priority: r.priority,
  startsOn: r.starts_on, endsOn: r.ends_on, recurring: !!r.recurring, accent: r.accent, accent2: r.accent2, decoration: r.decoration });

// Is the theme's date window open on `today`? Recurring windows compare month-day and may wrap over New Year.
export function isActiveOn(t, today) {
  if (!t.recurring) return t.startsOn <= today && today <= t.endsOn;
  const md = today.slice(5), s = t.startsOn.slice(5), e = t.endsOn.slice(5);
  return s <= e ? s <= md && md <= e : md >= s || md <= e;
}

const TYPE_RANK = { holiday: 2, custom: 1, season: 0 };

// Which theme the site shows. Order: Standard mode → manual activation → date detection → Standard.
export function resolveSiteTheme(themes, settings, today) {
  const s = { ...SITE_THEME_DEFAULTS, ...settings };
  if (s.mode !== 'automatic') return { theme: null, reason: 'standard' };
  if (s.manual?.id) {
    const t = themes.find((x) => x.id === s.manual.id && x.enabled);
    if (t && (!s.manual.until || today <= s.manual.until)) return { theme: t, reason: 'manual' };
  }
  if (!s.detection) return { theme: null, reason: 'no-detection' };
  const open = themes.filter((t) => t.enabled && isActiveOn(t, today) && (t.type !== 'season' || s.seasonalEffects));
  open.sort((a, b) => b.priority - a.priority || TYPE_RANK[b.type] - TYPE_RANK[a.type] || a.id.localeCompare(b.id));
  return open[0] ? { theme: open[0], reason: 'automatic' } : { theme: null, reason: 'none' };
}

// ---- storage ---------------------------------------------------------------------------------------------------
let seeded = false;
export async function ensureBuiltinThemes(force = false) {
  if (seeded && !force) return;
  const d = getDb(), ts = now();
  const ins = d.prepare(`INSERT INTO site_themes(id, name, type, builtin, enabled, priority, starts_on, ends_on, recurring, accent, accent2, decoration, created_at, updated_at)
    VALUES (?,?,?,1,1,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
  for (const t of BUILTIN_THEMES) await ins.run(t.id, t.name, t.type, t.priority, t.starts_on, t.ends_on, t.recurring, t.accent, t.accent2, t.decoration, ts, ts);
  seeded = true;
}
export async function listThemes() {
  await ensureBuiltinThemes();
  const rows = await getDb().prepare('SELECT * FROM site_themes ORDER BY builtin DESC, CASE type WHEN \'holiday\' THEN 0 WHEN \'custom\' THEN 1 ELSE 2 END, starts_on, id').all();
  return rows.map(themeRow);
}
export async function siteThemeSettings() { return { ...SITE_THEME_DEFAULTS, ...((await getSetting('siteThemes', null)) || {}) }; }
export async function saveSiteThemeSettings(next, by) { await setSetting('siteThemes', next, by); return next; }
export async function currentSiteTheme(date = new Date()) {
  const [themes, settings] = await Promise.all([listThemes(), siteThemeSettings()]);
  const today = todayIn(date);
  return { today, settings, themes, ...resolveSiteTheme(themes, settings, today) };
}

// Restore every built-in theme to its shipped dates, colours and priority (custom themes are kept).
export async function resetBuiltinThemes() {
  const d = getDb(), ts = now();
  const up = d.prepare('UPDATE site_themes SET name = ?, type = ?, enabled = 1, priority = ?, starts_on = ?, ends_on = ?, recurring = ?, accent = ?, accent2 = ?, decoration = ?, updated_at = ? WHERE id = ?');
  for (const t of BUILTIN_THEMES) await up.run(t.name, t.type, t.priority, t.starts_on, t.ends_on, t.recurring, t.accent, t.accent2, t.decoration, ts, t.id);
  await ensureBuiltinThemes(true);
}

// Checks an admin-submitted theme. Returns { value, problems }.
export function checkTheme(b, { builtin = false } = {}) {
  const P = [];
  const add = (path, message) => P.push({ path, message });
  const name = typeof b.name === 'string' ? b.name.replace(/[<>]/g, '').trim() : '';
  if (!name || name.length > 40) add('name', 'Enter a name of 1–40 characters.');
  const type = builtin ? null : (b.type ?? 'custom');
  if (!builtin && !THEME_TYPES.includes(type)) add('type', 'Choose a theme type.');
  if (!validDate(b.startsOn)) add('startsOn', 'Enter a valid activation date.');
  if (!validDate(b.endsOn)) add('endsOn', 'Enter a valid expiration date.');
  const recurring = !!b.recurring;
  if (!recurring && validDate(b.startsOn) && validDate(b.endsOn) && b.endsOn < b.startsOn) add('endsOn', 'The expiration date must be on or after the activation date.');
  const priority = Number(b.priority);
  if (!Number.isInteger(priority) || priority < 0 || priority > 100) add('priority', 'Priority must be a whole number from 0 to 100.');
  if (!COLOR_RE.test(b.accent || '')) add('accent', 'Choose a colour.');
  if (!COLOR_RE.test(b.accent2 || '')) add('accent2', 'Choose a colour.');
  if (!DECORATIONS.includes(b.decoration)) add('decoration', 'Choose a decoration.');
  return { problems: P, value: { name, type, startsOn: b.startsOn, endsOn: b.endsOn, recurring, priority, accent: String(b.accent).toLowerCase(), accent2: String(b.accent2).toLowerCase(), decoration: b.decoration, enabled: b.enabled === undefined ? true : !!b.enabled } };
}

// What the player site needs (no admin details).
export const publicTheme = (t) => (t ? { id: t.id, name: t.name, type: t.type, accent: t.accent, accent2: t.accent2, decoration: t.decoration } : null);
