// Theme Management: Automatic / Standard mode, the seasonal & holiday theme table, manual activation and preview.
// Reading needs 'themes:read', every change needs 'themes:write' (checked by the router on the server).
import { getDb, now } from '../db.mjs';
import { HttpError, bad } from '../http.mjs';
import { audit } from '../security.mjs';
import { mustConfirm, problemsError } from './util.mjs';
import { currentSiteTheme, siteThemeSettings, saveSiteThemeSettings, listThemes, checkTheme, resetBuiltinThemes, ensureBuiltinThemes, publicTheme, validDate, SITE_THEME_DEFAULTS, DECORATIONS, THEME_TYPES } from '../site-themes.mjs';

const SWITCHES = ['detection', 'seasonalEffects', 'holidayDecorations', 'animations'];

async function overview() {
  const c = await currentSiteTheme();
  return { today: c.today, settings: c.settings, themes: c.themes, active: { theme: c.theme ? c.theme.id : null, reason: c.reason }, decorations: DECORATIONS, types: THEME_TYPES };
}
async function themeById(id) {
  await ensureBuiltinThemes();
  const r = await getDb().prepare('SELECT * FROM site_themes WHERE id = ?').get(id);
  if (!r) throw new HttpError(404, 'Theme not found.');
  return r;
}
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'theme';

export function register(router) {
  router.add('GET', '/api/admin/site-themes', async () => overview(), { auth: true, perm: 'themes:read' });

  // Mode and switches. Partial updates: { mode?, detection?, seasonalEffects?, holidayDecorations?, animations? }
  router.add('PUT', '/api/admin/site-themes/settings', async (ctx) => {
    const b = await ctx.json();
    const s = await siteThemeSettings();
    if (b.mode !== undefined) { if (!['automatic', 'standard'].includes(b.mode)) throw bad('Unknown theme mode.'); s.mode = b.mode; }
    for (const k of SWITCHES) if (b[k] !== undefined) { if (typeof b[k] !== 'boolean') throw bad(`"${k}" must be on or off.`); s[k] = b[k]; }
    await saveSiteThemeSettings(s, ctx.admin.username);
    await audit(ctx, 'sitetheme.settings', 'site_theme', null, b);
    return overview();
  }, { auth: true, perm: 'themes:write' });

  // Manual activation: shows this theme regardless of dates until `until` (inclusive) or until it is disabled.
  router.add('POST', '/api/admin/site-themes/activate', async (ctx) => {
    const b = await ctx.json();
    const t = await themeById(b.id);
    if (!t.enabled) throw bad('Enable the theme before activating it.');
    if (b.until != null && b.until !== '' && !validDate(b.until)) throw bad('Enter a valid end date.');
    const s = await siteThemeSettings();
    s.manual = { id: t.id, until: b.until || null };
    s.mode = 'automatic'; // a theme can only be shown outside Standard mode
    await saveSiteThemeSettings(s, ctx.admin.username);
    await audit(ctx, 'sitetheme.activate', 'site_theme', t.id, { until: s.manual.until });
    return overview();
  }, { auth: true, perm: 'themes:write' });

  // Disable whatever is shown now: a manual activation is cleared; an automatically chosen theme is disabled.
  router.add('POST', '/api/admin/site-themes/disable-current', async (ctx) => {
    const c = await currentSiteTheme();
    if (!c.theme) throw bad('The Standard theme is active: there is no theme to disable.');
    if (c.reason === 'manual') {
      await saveSiteThemeSettings({ ...c.settings, manual: null }, ctx.admin.username);
    } else {
      await getDb().prepare('UPDATE site_themes SET enabled = 0, updated_at = ? WHERE id = ?').run(now(), c.theme.id);
    }
    await audit(ctx, 'sitetheme.disable_current', 'site_theme', c.theme.id, { reason: c.reason });
    return overview();
  }, { auth: true, perm: 'themes:write' });

  // Back to factory state: Standard mode, all switches on, no manual theme, built-in themes restored. Custom themes are kept.
  router.add('POST', '/api/admin/site-themes/reset', async (ctx) => {
    await saveSiteThemeSettings({ ...SITE_THEME_DEFAULTS }, ctx.admin.username);
    await resetBuiltinThemes();
    await audit(ctx, 'sitetheme.reset', 'site_theme');
    return overview();
  }, { auth: true, perm: 'themes:write' });

  router.add('POST', '/api/admin/site-themes', async (ctx) => {
    const { value: v, problems } = checkTheme(await ctx.json());
    if (problems.length) throw problemsError({ list: problems });
    const d = getDb();
    let id = 'custom-' + slug(v.name), n = 1;
    while (await d.prepare('SELECT 1 FROM site_themes WHERE id = ?').get(id)) id = `custom-${slug(v.name)}-${++n}`;
    const ts = now();
    await d.prepare(`INSERT INTO site_themes(id, name, type, builtin, enabled, priority, starts_on, ends_on, recurring, accent, accent2, decoration, created_at, updated_at)
      VALUES (?,?,?,0,?,?,?,?,?,?,?,?,?,?)`).run(id, v.name, v.type, v.enabled ? 1 : 0, v.priority, v.startsOn, v.endsOn, v.recurring ? 1 : 0, v.accent, v.accent2, v.decoration, ts, ts);
    await audit(ctx, 'sitetheme.create', 'site_theme', id, v);
    return { status: 201, body: { id, ...(await overview()) } };
  }, { auth: true, perm: 'themes:write' });

  // Edit a theme, or just { enabled } to enable / disable it.
  router.add('PUT', '/api/admin/site-themes/:id', async (ctx) => {
    const cur = await themeById(ctx.params.id);
    const b = await ctx.json();
    const d = getDb();
    if (Object.keys(b).length === 1 && typeof b.enabled === 'boolean') {
      await d.prepare('UPDATE site_themes SET enabled = ?, updated_at = ? WHERE id = ?').run(b.enabled ? 1 : 0, now(), cur.id);
      if (!b.enabled) { // a disabled theme cannot stay manually active
        const s = await siteThemeSettings();
        if (s.manual?.id === cur.id) await saveSiteThemeSettings({ ...s, manual: null }, ctx.admin.username);
      }
      await audit(ctx, b.enabled ? 'sitetheme.enable' : 'sitetheme.disable', 'site_theme', cur.id);
      return overview();
    }
    const { value: v, problems } = checkTheme(b, { builtin: !!cur.builtin });
    if (problems.length) throw problemsError({ list: problems });
    await d.prepare('UPDATE site_themes SET name = ?, type = ?, enabled = ?, priority = ?, starts_on = ?, ends_on = ?, recurring = ?, accent = ?, accent2 = ?, decoration = ?, updated_at = ? WHERE id = ?')
      .run(v.name, cur.builtin ? cur.type : v.type, v.enabled ? 1 : 0, v.priority, v.startsOn, v.endsOn, v.recurring ? 1 : 0, v.accent, v.accent2, v.decoration, now(), cur.id);
    if (!v.enabled) { const s = await siteThemeSettings(); if (s.manual?.id === cur.id) await saveSiteThemeSettings({ ...s, manual: null }, ctx.admin.username); }
    await audit(ctx, 'sitetheme.update', 'site_theme', cur.id, v);
    return overview();
  }, { auth: true, perm: 'themes:write' });

  router.add('DELETE', '/api/admin/site-themes/:id', async (ctx) => {
    mustConfirm(ctx.query, ctx.params.id);
    const cur = await themeById(ctx.params.id);
    if (cur.builtin) throw bad('Built-in themes cannot be deleted. Disable it instead.');
    await getDb().prepare('DELETE FROM site_themes WHERE id = ?').run(cur.id);
    const s = await siteThemeSettings();
    if (s.manual?.id === cur.id) await saveSiteThemeSettings({ ...s, manual: null }, ctx.admin.username);
    await audit(ctx, 'sitetheme.delete', 'site_theme', cur.id, { name: cur.name });
    return overview();
  }, { auth: true, perm: 'themes:write' });
}

// Public: the theme the player site should show right now (or a preview of one theme by id).
export function registerPublic(router) {
  router.add('GET', '/api/public/site-theme', async (ctx) => {
    const c = await currentSiteTheme();
    let theme = c.theme, preview = false;
    if (typeof ctx.query.preview === 'string' && ctx.query.preview) {
      const t = c.themes.find((x) => x.id === ctx.query.preview);
      if (t) { theme = t; preview = true; }
    }
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: {
      mode: c.settings.mode, today: c.today, reason: preview ? 'preview' : c.reason, preview,
      theme: publicTheme(theme), decorations: !!c.settings.holidayDecorations, animations: !!c.settings.animations,
    } };
  });
}
// Helper for tests / other modules.
export { listThemes };
