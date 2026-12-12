// Test für die Runden-Duelle (Augenmaß und Timing) gegen Demo-Bots, danach Kassenprüfung.
process.env.DB_DIR = 'memory'; delete process.env.DATABASE_URL; process.env.ADMIN_PASSWORD = 'test-admin-pass';
const WebSocket = require('ws');
const { server, ready } = require('../server/index.js');
const { setSetting, close } = require('../server/db');
const wallet = require('../server/wallet');
const ok = (c, m) => { if (!c) { console.error('FEHLER:', m); process.exit(1); } console.log('  ✓', m); };
let base;
const api = async (p, body, token) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const client = token => new Promise(res => { const ws = new WebSocket(base.replace('http', 'ws') + '/ws'); const c = { ws, handlers: [] }; ws.on('message', d => { const m = JSON.parse(d); c.handlers.slice().forEach(h => h(m)); }); ws.on('open', () => { ws.send(JSON.stringify({ t: 'auth', token })); res(c); }); c.send = m => ws.send(JSON.stringify(m)); c.until = (f, ms = 120000) => new Promise((r, j) => { const h = m => { if (f(m)) { c.handlers.splice(c.handlers.indexOf(h), 1); r(m); } }; c.handlers.push(h); setTimeout(() => j(new Error('Timeout')), ms); }); });
const circle = Array.from({ length: 60 }, (_, k) => [.5 + .35 * Math.cos(k / 58 * 6.3), .5 + .35 * Math.sin(k / 58 * 6.3)]);
(async () => {
  await ready; await setSetting('bot_fill_seconds', 1); await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port;
  const tok = (await api('/api/register', { username: 'eva', password: 'passwort1', birthdate: '1990-01-01', confirm18: true })).token; await api('/api/deposit', { amount: 5000 }, tok);
  const C = await client(tok); await C.until(m => m.t === 'hello');
  let errors = 0; C.handlers.push(m => { if (m.t === 'move_error') errors++; });
  for (const game of ['stop', 'half', 'hue', 'est', 'circle', 'percept']) {
    console.log(game);
    const before = await wallet.balance(1); C.send({ t: 'queue', game, stake: 100 });
    await C.until(x => x.t === 'match', 5000);
    const done = new Set();
    const h = m => { if (m.t !== 'state') return; const s = m.state, k = s.round + s.phase; if (s.phase !== 'answer' || s.mine || done.has(k)) return; done.add(k); const t = s.task;
      if (game === 'stop') { C.send({ t: 'move', data: { live: 'start' } }); setTimeout(() => C.send({ t: 'move', data: { stop: true } }), t.tg * 1000); }
      if (game === 'half') C.send({ t: 'move', data: { x: t.X + t.L / 2 + 1 } });
      if (game === 'hue') C.send({ t: 'move', data: { h: 100 } });
      if (game === 'est') C.send({ t: 'move', data: { v: 500 } });
      if (game === 'circle') C.send({ t: 'move', data: { pts: circle } });
      if (game === 'percept') C.send({ t: 'move', data: t.k === 'count' ? { v: 60 } : t.k === 'angle' ? { a: t.tg } : t.k === 'tempo' ? { ji: 30, off: 20, n: 8 } : { x: 400 } }); };
    C.handlers.push(h);
    const e = await C.until(x => x.t === 'end'); C.handlers.splice(C.handlers.indexOf(h), 1);
    ok(['win', 'lose', 'draw'].includes(e.result) && await wallet.balance(1) === before + e.net, `${e.result}: ${e.reason} (${e.net} Cent), Guthaben stimmt`);
  }
  ok(errors === 0, 'Keine abgelehnten Antworten');
  const au = await wallet.audit(); ok(au.ok, 'Kassenprüfung in Ordnung');
  console.log('\nAugenmaß-Spiele bestanden.'); C.ws.close(); server.close(); await close(); process.exit(0);
})().catch(e => { console.error('FEHLER:', e); process.exit(1); });
