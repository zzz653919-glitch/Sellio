// Theme Management: Automatic / Standard mode for the player site's seasonal & holiday themes.
// Every switch and button calls the server at once; the player site picks the change up on its next check.
import { h, tr } from '../dom.js';
import { get, post, put, del, can } from '../api.js';
import { modal, confirmDialog, field, input, select, toast, badge, problemsBox, loadingState, errorState, toggle } from '../ui.js';

const GLYPH = { snow: '❄', sparkle: '✦', lights: '● ● ●', petals: '✿', tulips: '❀', crescent: '☾', confetti: '▲ ■ ●', leaves: '❦', sun: '☀', none: '' };
const DECOR_NAMES = { snow: 'Snowfall', sparkle: 'Golden sparkles', lights: 'String lights', petals: 'Blossom petals', tulips: 'Tulips', crescent: 'Crescent & stars', confetti: 'Flag confetti', leaves: 'Falling leaves', sun: 'Sun rays', none: 'No decoration' };
const TYPE_NAMES = { holiday: 'Holiday', season: 'Season', custom: 'Custom' };
const REASONS = { automatic: 'Chosen automatically for today', manual: 'Activated manually', standard: 'Standard mode is on', 'no-detection': 'Automatic detection is off', none: 'No theme is scheduled for today' };
const HEX = /^#[0-9a-fA-F]{6}$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso, yearly) => { const [y, m, d] = iso.split('-'); const md = `${+d} ${tr(MONTHS[+m - 1])}`; return yearly ? md : `${md} ${y}`; };

// A small card that shows a theme's colours and decoration (the Standard theme when `t` is null).
function previewCard(t, { big = false } = {}) {
  const bg = t ? `radial-gradient(120% 90% at 50% 0%, ${t.accent}cc, transparent 70%), linear-gradient(160deg, #0d2e20, #08130e)` : 'radial-gradient(120% 90% at 50% 0%, #1f6b4a99, transparent 70%), linear-gradient(160deg, #0d2e20, #08130e)';
  return h('div', { class: 'st-card' + (big ? ' big' : ''), style: { background: bg }, 'aria-hidden': 'true' },
    h('span', { class: 'st-glyph', style: { color: t ? t.accent2 : '#c9a54a' } }, t ? GLYPH[t.decoration] || '' : '♜'),
    h('span', { class: 'st-word' }, 'Mateo'));
}
function colorInput(value, onchange, label) {
  const txt = h('input', { type: 'text', value, maxlength: 7, 'aria-label': label + ' hex', style: { width: '92px', fontFamily: 'var(--mono)' } });
  const pick = h('input', { type: 'color', value: HEX.test(value) ? value : '#000000', 'aria-label': label });
  pick.oninput = () => { txt.value = pick.value; onchange(pick.value); };
  txt.oninput = () => { if (HEX.test(txt.value)) { pick.value = txt.value; onchange(txt.value.toLowerCase()); } };
  return h('div', { class: 'row', style: { gap: '6px' } }, pick, txt);
}
const previewUrl = (id) => `../?site-theme-preview=${encodeURIComponent(id)}#/home`;

export async function mount(host, ctx) {
  const writable = can('themes:write');
  let D;
  host.replaceChildren(loadingState(6));
  try { D = await get('/api/admin/site-themes'); } catch (e) { host.replaceChildren(errorState(e, () => mount(host, ctx))); return; }
  let selected = D.active.theme || D.themes.find((t) => t.enabled)?.id || D.themes[0]?.id;
  let until = '';

  const call = async (fn, done) => {
    try { D = await fn(); if (done) toast(done); } catch (e) { toast(e.message, 'bad'); try { D = await get('/api/admin/site-themes'); } catch { /* keep the old view */ } }
    draw();
  };
  const byId = (id) => D.themes.find((t) => t.id === id);

  function statusOf(t) {
    if (D.active.theme === t.id) return badge(D.active.reason === 'manual' ? 'Active · manual' : 'Active now', 'good');
    if (!t.enabled) return badge('Disabled', 'warn');
    if (D.settings.manual?.id === t.id) return badge('Manual · expired', 'warn');
    if (t.type === 'season' && !D.settings.seasonalEffects) return badge('Seasons off', 'warn');
    return badge('Scheduled', 'info');
  }

  // ---------------------------------------------------------------- current theme
  function currentCard() {
    const t = byId(D.active.theme);
    const manual = D.active.reason === 'manual' ? D.settings.manual : null;
    const automatic = D.settings.mode === 'automatic';
    return h('section', { class: 'card st-current' },
      previewCard(t, { big: true }),
      h('div', { class: 'stack tight', style: { flex: '1 1 260px', minWidth: 0 } },
        h('div', { class: 'lbl' }, 'Current active theme'),
        h('h3', { style: { margin: 0, fontSize: '1.5rem' } }, t ? t.name : tr('Standard theme')),
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          badge(automatic ? 'Automatic mode' : 'Standard mode', automatic ? 'good' : 'info'),
          t ? badge(TYPE_NAMES[t.type]) : null),
        h('p', { class: 'muted small', style: { margin: 0 } }, tr(REASONS[D.active.reason] || ''),
          manual?.until ? ` · ${tr('until')} ${fmtDate(manual.until)}` : '', ` · ${tr('Today')}: ${fmtDate(D.today)} (${tr('Tashkent time')})`),
        h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '6px' } },
          writable ? h('button', { class: 'btn primary', type: 'button', disabled: automatic, onclick: () => call(() => put('/api/admin/site-themes/settings', { mode: 'automatic' }), 'Automatic mode is on.') }, 'Activate Automatic Mode') : null,
          writable ? h('button', { class: 'btn', type: 'button', disabled: !automatic, onclick: () => call(() => put('/api/admin/site-themes/settings', { mode: 'standard' }), 'Standard theme is on everywhere.') }, 'Activate Standard Mode') : null,
          writable ? h('button', { class: 'btn', type: 'button', disabled: !t, onclick: async () => {
            if (!(await confirmDialog({ title: 'Disable the current theme?', message: manual ? 'The manual activation ends and the site returns to automatic selection (or the Standard theme).' : `“${t.name}” will be disabled until you enable it again in the table.`, ok: 'Disable', danger: true }))) return;
            call(() => post('/api/admin/site-themes/disable-current', {}), 'Theme disabled.');
          } }, 'Disable Current Theme') : null,
          t ? h('a', { class: 'btn ghost', href: previewUrl(t.id), target: '_blank', rel: 'noopener' }, 'Preview Theme') : null)));
  }

  // ---------------------------------------------------------------- switches
  function switchesCard() {
    const row = (label, desc, on, onchange) => {
      const s = toggle(on, onchange, label); if (!writable) s.firstChild.disabled = true;
      return h('label', { class: 'st-switch' }, h('span', { class: 'grow' }, h('strong', null, label), h('br'), h('small', { class: 'muted' }, desc)), s, h('span', { class: 'st-onoff' + (on ? ' on' : '') }, on ? 'ON' : 'OFF'));
    };
    const S = D.settings;
    const set = (patch, msg) => call(() => put('/api/admin/site-themes/settings', patch), msg);
    return h('section', { class: 'card stack' }, h('h3', null, 'Main controls'),
      row('Automatic Themes', 'Seasonal and holiday themes switch on and off by their dates. Off = Standard theme.', S.mode === 'automatic', (v) => set({ mode: v ? 'automatic' : 'standard' }, v ? 'Automatic mode is on.' : 'Standard theme is on everywhere.')),
      row('Automatic Theme Detection', 'Detect today’s season or holiday. Off = only a manually activated theme is shown.', S.detection, (v) => set({ detection: v }, 'Saved.')),
      row('Seasonal Effects', 'Allow the four season themes (winter, spring, summer, autumn).', S.seasonalEffects, (v) => set({ seasonalEffects: v }, 'Saved.')),
      row('Holiday Decorations', 'Draw decorations such as snow, petals or confetti. Off = only the soft colour glow.', S.holidayDecorations, (v) => set({ holidayDecorations: v }, 'Saved.')),
      row('Animations', 'Decorations move. Off = they stay still.', S.animations, (v) => set({ animations: v }, 'Saved.')));
  }

  // ---------------------------------------------------------------- manual activation
  function activateCard() {
    const opts = D.themes.filter((t) => t.enabled).map((t) => [t.id, `${t.name} · ${tr(TYPE_NAMES[t.type])}`]);
    if (!opts.some(([id]) => id === selected)) selected = opts[0]?.[0];
    const sel = select(opts, selected, { onchange: (e) => { selected = e.target.value; draw(); } });
    const untilIn = input({ type: 'date', value: until, oninput: (e) => { until = e.target.value; } });
    const t = byId(selected);
    return h('section', { class: 'card stack' }, h('h3', null, 'Theme switching'),
      h('p', { class: 'muted small', style: { margin: 0 } }, 'A manually activated theme overrides automatic detection. When it ends or is disabled, the site goes back to automatic selection if detection is on, otherwise to the Standard theme.'),
      h('div', { class: 'grid g2' }, field('Theme', sel), field('Show until (optional)', untilIn, { hint: 'Inclusive. Empty = until you disable it.' })),
      h('div', { class: 'row wrap', style: { gap: '8px' } },
        writable ? h('button', { class: 'btn primary', type: 'button', disabled: !selected, onclick: () => call(() => post('/api/admin/site-themes/activate', { id: selected, until: until || null }), 'Theme activated.') }, 'Activate Selected Theme') : null,
        t ? h('a', { class: 'btn', href: previewUrl(t.id), target: '_blank', rel: 'noopener' }, 'Preview Theme') : null,
        writable ? h('button', { class: 'btn danger', type: 'button', style: { marginLeft: 'auto' }, onclick: async () => {
          if (!(await confirmDialog({ title: 'Reset to default?', message: 'Standard mode, all switches on, no manual theme, and every built-in theme back to its original dates, colours and priority. Custom themes are kept.', ok: 'Reset to Default', danger: true }))) return;
          call(() => post('/api/admin/site-themes/reset', {}), 'Theme settings reset.');
        } }, 'Reset to Default') : null));
  }

  // ---------------------------------------------------------------- table
  function table() {
    const rows = D.themes.map((t) => h('tr', null,
      h('td', null, h('div', { class: 'row', style: { gap: '10px', flexWrap: 'nowrap' } }, previewCard(t), h('div', null, h('strong', null, t.name), h('br'), h('small', { class: 'muted' }, tr(DECOR_NAMES[t.decoration]))))),
      h('td', null, tr(TYPE_NAMES[t.type]), t.builtin ? h('div', null, h('small', { class: 'faint' }, 'Built-in')) : null),
      h('td', null, fmtDate(t.startsOn, t.recurring), t.recurring ? h('div', null, h('small', { class: 'faint' }, 'every year')) : null),
      h('td', null, fmtDate(t.endsOn, t.recurring)),
      h('td', null, writable ? input({ type: 'number', min: 0, max: 100, step: 1, value: t.priority, 'aria-label': `Priority of ${t.name}`, style: { width: '74px' }, onchange: (e) => { const v = Number(e.target.value); if (!Number.isInteger(v) || v < 0 || v > 100) { toast('Priority must be a whole number from 0 to 100.', 'bad'); e.target.value = t.priority; return; } call(() => put(`/api/admin/site-themes/${t.id}`, { ...t, priority: v }), 'Priority saved.'); } }) : String(t.priority)),
      h('td', null, statusOf(t)),
      h('td', { class: 'actions' }, h('div', { class: 'row wrap', style: { gap: '6px', justifyContent: 'flex-end' } },
        writable ? h('button', { class: 'btn sm', type: 'button', onclick: () => themeDialog(t) }, 'Edit') : null,
        h('a', { class: 'btn sm', href: previewUrl(t.id), target: '_blank', rel: 'noopener' }, 'Preview'),
        writable ? h('button', { class: 'btn sm', type: 'button', onclick: () => call(() => put(`/api/admin/site-themes/${t.id}`, { enabled: !t.enabled }), t.enabled ? 'Theme disabled.' : 'Theme enabled.') }, t.enabled ? 'Disable' : 'Enable') : null,
        writable && !t.builtin ? h('button', { class: 'btn sm danger', type: 'button', onclick: async () => {
          if (!(await confirmDialog({ title: 'Delete custom theme?', message: `Delete “${t.name}”? This cannot be undone.`, ok: 'Delete', danger: true, typeToConfirm: t.id }))) return;
          call(() => del(`/api/admin/site-themes/${t.id}`, { confirm: t.id }), 'Theme deleted.');
        } }, 'Delete') : null))));
    return h('section', { class: 'card stack' },
      h('div', { class: 'row spread' }, h('h3', { style: { margin: 0 } }, 'All themes'), writable ? h('button', { class: 'btn sm primary', type: 'button', onclick: () => themeDialog(null) }, 'Create custom theme') : null),
      h('p', { class: 'muted small', style: { margin: 0 } }, 'When several themes overlap, the highest priority wins (0–100). Ramadan and the two Eids follow the lunar calendar: update their dates every year.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data st-table' },
        h('thead', null, h('tr', null, ['Theme Name', 'Theme Type', 'Activation Date', 'Expiration Date', 'Priority', 'Status', 'Actions'].map((c) => h('th', null, c)))),
        h('tbody', null, rows))));
  }

  // ---------------------------------------------------------------- create / edit
  function themeDialog(t) {
    const isNew = !t;
    const today = D.today;
    const d = t ? { ...t } : { name: '', type: 'custom', startsOn: today, endsOn: today, recurring: false, priority: 60, accent: '#c9a54a', accent2: '#f3e2a6', decoration: 'sparkle', enabled: true };
    const problems = h('div');
    const live = h('div');
    const redraw = () => live.replaceChildren(previewCard(d, { big: true }));
    redraw();
    const F = {
      name: field('Theme name', input({ value: d.name, maxlength: 40, oninput: (e) => { d.name = e.target.value; } })),
      type: field('Theme type', select(Object.entries(TYPE_NAMES).map(([k, v]) => [k, tr(v)]), d.type, { disabled: !!t?.builtin, onchange: (e) => { d.type = e.target.value; } })),
      startsOn: field('Activation date', input({ type: 'date', value: d.startsOn, oninput: (e) => { d.startsOn = e.target.value; } })),
      endsOn: field('Expiration date', input({ type: 'date', value: d.endsOn, oninput: (e) => { d.endsOn = e.target.value; } })),
      priority: field('Priority (0–100)', input({ type: 'number', min: 0, max: 100, step: 1, value: d.priority, oninput: (e) => { d.priority = e.target.value === '' ? NaN : Number(e.target.value); } }), { hint: 'Holidays 70–95, seasons 10 by default.' }),
      decoration: field('Decoration', select(Object.entries(DECOR_NAMES).map(([k, v]) => [k, tr(v)]), d.decoration, { onchange: (e) => { d.decoration = e.target.value; redraw(); } })),
      accent: field('Glow colour', colorInput(d.accent, (v) => { d.accent = v; redraw(); }, 'Glow colour')),
      accent2: field('Decoration colour', colorInput(d.accent2, (v) => { d.accent2 = v; redraw(); }, 'Decoration colour')),
    };
    const save = h('button', { class: 'btn primary', type: 'button' }, isNew ? 'Create theme' : 'Save theme');
    const m = modal({ title: isNew ? 'Create custom theme' : `Edit theme: ${t.name}`, wide: true,
      body: h('div', { class: 'stack' }, problems, h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap' } }, live,
        h('div', { class: 'stack', style: { flex: '1 1 320px', minWidth: 0 } }, h('div', { class: 'grid g2' }, F.name, F.type), h('div', { class: 'grid g2' }, F.startsOn, F.endsOn),
          h('label', { class: 'row' }, toggle(d.recurring, (v) => { d.recurring = v; }, 'Repeat every year'), tr('Repeat every year (the year is ignored)')),
          h('div', { class: 'grid g2' }, F.priority, F.decoration), h('div', { class: 'grid g2' }, F.accent, F.accent2),
          h('label', { class: 'row' }, toggle(d.enabled, (v) => { d.enabled = v; }, 'Enabled'), tr('Enabled'))))),
      footer: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel'), save] });
    save.onclick = async () => {
      Object.values(F).forEach((f) => f.setError(null)); problems.replaceChildren();
      save.disabled = true;
      try {
        D = isNew ? (await post('/api/admin/site-themes', d)) : (await put(`/api/admin/site-themes/${t.id}`, d));
        m.close(); toast(isNew ? 'Theme created.' : 'Theme saved.'); draw();
      } catch (e) {
        const det = Array.isArray(e.details) ? e.details : [];
        det.forEach((x) => F[x.path]?.setError(x.message));
        problems.replaceChildren(problemsBox(det.length ? det : [{ message: e.message }], e.message) || '');
        save.disabled = false;
      }
    };
  }

  function draw() {
    host.replaceChildren(
      h('div', { class: 'page-head' }, h('div', null, h('h2', null, 'Theme Management'), h('p', null, 'Automatic seasonal and holiday themes, or the Standard Mateo design. Changes reach the player site within a minute, without a new deployment.'))),
      !writable ? h('div', { class: 'notice', style: { marginBottom: '14px' } }, 'You have read-only access to themes.') : h('span', { hidden: true }),
      h('div', { class: 'stack' }, currentCard(), h('div', { class: 'grid g2 st-grid' }, switchesCard(), activateCard()), table()));
  }
  draw();
}
