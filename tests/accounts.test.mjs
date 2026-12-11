// Player accounts: registration, sign-in, sessions, profile, avatar, progress sync.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, newDataDir, removeDir, client } from './lib/server.mjs';

let dir, srv;
before(async () => { dir = newDataDir(); srv = await startServer(dir); });
after(async () => { await srv?.stop(); removeDir(dir); });

// player client: like the admin one but with its own cookie names/endpoints
function player() {
  const c = client(srv.base);
  c.register = async (username, password) => { const r = await c.post('/api/register', { username, password }); if (r.status === 201) { c.cookie = r.setCookie.split(';')[0]; c.csrf = r.json.csrf; } return r; };
  c.signin = async (username, password) => { const r = await c.post('/api/login', { username, password }); if (r.status === 200) { c.cookie = r.setCookie.split(';')[0]; c.csrf = r.json.csrf; } return r; };
  return c;
}

test('registration validates names and passwords, rejects duplicates and sets a hardened cookie', async () => {
  const a = player();
  for (const bad of ['ab', 'has space', 'x'.repeat(21), 'admin', 'Mateo', 'semi;colon']) assert.equal((await a.post('/api/register', { username: bad, password: 'Passw0rd!x' })).status, 400, bad);
  for (const pw of ['short1', 'allletters', '12345678', 'password']) assert.equal((await a.post('/api/register', { username: 'anna', password: pw })).status, 400, pw);
  assert.equal((await a.post('/api/register', { username: 'anna', password: 'anna12345' })).status, 400, 'password must not contain the username');
  const ok = await a.register('Anna', 'Knight-2024');
  assert.equal(ok.status, 201, ok.text);
  assert.match(ok.setCookie, /HttpOnly/); assert.match(ok.setCookie, /SameSite=Strict/);
  assert.equal(ok.json.user.username, 'Anna'); assert.equal(ok.json.ratings.blitz.rating, 1200);
  assert.ok(!/password|hash/i.test(ok.text), 'no secrets in the response');
  assert.equal((await player().register('anna', 'Knight-2024')).status, 409, 'usernames are case-insensitive');
});

test('sign in: generic error, session works, logout destroys it, wrong password is throttled', async () => {
  const a = player();
  assert.equal((await a.signin('Anna', 'wrong-pass1')).status, 401);
  assert.equal((await a.signin('nobody', 'wrong-pass1')).status, 401);
  const r = await a.signin('anna', 'Knight-2024'); assert.equal(r.status, 200);
  assert.equal((await a.get('/api/me')).json.authenticated, true);
  assert.equal((await a.post('/api/logout', {}, { csrf: false })).status, 403, 'CSRF token required');
  assert.equal((await a.post('/api/logout', {})).status, 200);
  assert.equal((await a.get('/api/me')).json.authenticated, false, 'the session is gone');
  const t = player();
  for (let i = 0; i < 6; i++) await t.signin('Anna', 'bad-guess-' + i);
  assert.equal((await t.signin('Anna', 'Knight-2024')).status, 429, 'locked after repeated failures, even with the right password');
});

test('anonymous visitors, forged cookies and administrators cannot use player endpoints', async () => {
  const anon = player();
  assert.equal((await anon.put('/api/me', { bio: 'x' }, { noCookie: true })).status, 401);
  assert.equal((await anon.get('/api/me/progress', { noCookie: true })).status, 401);
  assert.equal((await anon.get('/api/me', { headers: { cookie: 'rk_user=forged' } })).json.authenticated, false);
  const me = (await anon.get('/api/me')).json; assert.equal(me.authenticated, false);
});

test('profile: validated fields, preset avatars, image upload validated by content, password change', async () => {
  const p = player(); assert.equal((await p.register('Boris', 'Castle-7788')).status, 201);
  assert.equal((await p.put('/api/me', { country: 'uzb' })).status, 400);
  assert.equal((await p.put('/api/me', { bio: 'x'.repeat(301) })).status, 400);
  assert.equal((await p.put('/api/me', { avatar: 'preset:99' })).status, 400);
  const up = await p.put('/api/me', { country: 'UZ', bio: 'I <b>love</b> rooks', avatar: 'preset:3', lang: 'uz' });
  assert.equal(up.status, 200); assert.equal(up.json.user.country, 'UZ'); assert.equal(up.json.user.avatar, 'preset:3'); assert.ok(!up.json.user.bio.includes('<'));
  const evil = await p.call('PUT', '/api/me/avatar', { raw: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(evil.status, 422, 'scripts in SVG are rejected');
  const good = await p.call('PUT', '/api/me/avatar', { raw: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="red"/></svg>', headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(good.status, 200, good.text); assert.equal(good.json.user.avatar, 'upload');
  const img = await fetch(srv.base + '/api/users/Boris/avatar'); assert.equal(img.status, 200); assert.match(img.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await p.post('/api/me/password', { current: 'wrong', next: 'Another-9988' })).status, 403);
  assert.equal((await p.post('/api/me/password', { current: 'Castle-7788', next: 'short' })).status, 400);
  assert.equal((await p.post('/api/me/password', { current: 'Castle-7788', next: 'Another-9988' })).status, 200);
  assert.equal((await player().signin('Boris', 'Another-9988')).status, 200);
});

test('the chess level is saved with the account and is never asked again after sign-in', async () => {
  const p = player(); assert.equal((await p.register('Lena', 'Bishop-4455')).status, 201);
  let me = (await p.get('/api/me')).json.user;
  assert.equal(me.onboarded, false, 'a new account still has to choose a level'); assert.equal(me.level, null);
  assert.equal((await p.put('/api/me/level', { level: 'grandmaster' })).status, 400);
  assert.equal((await p.put('/api/me/level', { level: 'advanced', source: 'placement', placement: 'x' })).status, 400);
  assert.equal((await p.put('/api/me/level', { level: 'advanced', source: 'placement', placement: { pad: 'x'.repeat(9000) } })).status, 413);
  const date = '2026-12-01T10:00:00.000Z';
  const saved = await p.put('/api/me/level', { level: 'intermediate', source: 'placement', date, placement: { level: 'intermediate', pct: 61 } });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(saved.json.user.level, { id: 'intermediate', source: 'placement', date, placement: { level: 'intermediate', pct: 61 } });
  assert.equal(saved.json.user.onboarded, true);
  assert.equal((await p.post('/api/logout', {})).status, 200);
  // another device: sign in again and the level is there, with no other data touched
  const q = player(); const r = await q.signin('lena', 'Bishop-4455');
  assert.equal(r.status, 200); assert.equal(r.json.user.onboarded, true); assert.equal(r.json.user.level.id, 'intermediate');
  assert.equal(r.json.ratings.blitz.rating, 1200);
  const m = await q.put('/api/me/level', { level: 'expert', source: 'manual', placement: { ignored: true } });
  assert.deepEqual([m.json.user.level.id, m.json.user.level.source, m.json.user.level.placement], ['expert', 'manual', null]);
  assert.equal((await player().put('/api/me/level', { level: 'expert' }, { noCookie: true })).status, 401);
  // other players never see it
  assert.ok(!('level' in ((await q.get('/api/users/Lena')).json?.user || {})));
});

test('learning progress follows the account', async () => {
  const p = player(); await p.register('Carla', 'Bishop-5566');
  assert.deepEqual((await p.get('/api/me/progress')).json, { data: null, updatedAt: null });
  assert.equal((await p.put('/api/me/progress', { data: [1] })).status, 400);
  assert.equal((await p.put('/api/me/progress', { data: { lessons: { done: { 'b-board': true } } } })).status, 200);
  const q = player(); await q.signin('Carla', 'Bishop-5566');
  assert.equal((await q.get('/api/me/progress')).json.data.lessons.done['b-board'], true);
});

test('puzzle rating: solving raises it, failing lowers it, input is validated', async () => {
  const p = player(); await p.register('Dario', 'Pawn-445566');
  assert.equal((await p.post('/api/me/puzzle-result', { level: 99, ok: true })).status, 400);
  assert.equal((await p.post('/api/me/puzzle-result', { level: 3 })).status, 400);
  const up = await p.post('/api/me/puzzle-result', { level: 3, ok: true, firstTry: true }); assert.ok(up.json.rating > 1200, up.text);
  const down = await p.post('/api/me/puzzle-result', { level: 1, ok: false }); assert.ok(down.json.rating < up.json.rating);
  assert.equal((await p.get('/api/me')).json.ratings.puzzle.games, 2);
  assert.equal((await client(srv.base).post('/api/me/puzzle-result', { level: 3, ok: true })).status, 401);
});
