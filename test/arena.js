// Test für Chaos-Duell, Schlangen-Arena und Loch-Arena gegen Demo-Bots, danach Kassenprüfung.
process.env.DB_DIR = 'memory'; if (!process.env.KEEP_DB) delete process.env.DATABASE_URL; process.env.ADMIN_PASSWORD = 'test-admin-pass';
const WebSocket = require('ws');
const { server, ready } = require('../server/index.js');
const { setSetting, close } = require('../server/db');
const wallet = require('../server/wallet');
const ok = (c, m) => { if (!c) { console.error('FEHLER:', m); process.exit(1); } console.log('  ✓', m); };
let base;
const api = async (p, body, token) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const client = token => new Promise(res => { const ws = new WebSocket(base.replace('http', 'ws') + '/ws'); const c = { ws, handlers: [] }; ws.on('message', d => { const m = JSON.parse(d); c.handlers.slice().forEach(h => h(m)); }); ws.on('open', () => { ws.send(JSON.stringify({ t: 'auth', token })); res(c); }); c.send = m => ws.send(JSON.stringify(m)); c.until = (f, ms = 150000) => new Promise((r, j) => { const h = m => { if (f(m)) { c.handlers.splice(c.handlers.indexOf(h), 1); r(m); } }; c.handlers.push(h); setTimeout(() => j(new Error('Timeout')), ms); }); });
(async () => {
  await ready; await setSetting('bot_fill_seconds', 1); await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port;
  const tok = (await api('/api/register', { username: 'tim', password: 'passwort1', birthdate: '1990-01-01', confirm18: true })).token; await api('/api/deposit', { amount: 5000 }, tok);
  const C = await client(tok); await C.until(m => m.t === 'hello');
  console.log('Chaos-Duell');
  let before = await wallet.balance(1); C.send({ t: 'queue', game: 'chaos', stake: 100 }); await C.until(x => x.t === 'match', 5000);
  const seen = new Set(); const h = m => { if (m.t === 'state' && m.state.phase === 'play' && !seen.has(m.state.i)) { seen.add(m.state.i); C.send({ t: 'move', data: { i: m.state.i, pass: true } }); } }; C.handlers.push(h);
  let e = await C.until(x => x.t === 'end'); C.handlers.splice(C.handlers.indexOf(h), 1);
  ok(e.result === 'win' && await wallet.balance(1) === before + e.net, `Immer geschafft → ${e.result}: ${e.reason} (${e.net} Cent)`);
  for (const game of ['snakeio', 'holeio']) {
    console.log(game === 'snakeio' ? 'Schlangen-Arena' : 'Loch-Arena');
    before = await wallet.balance(1); C.send({ t: 'queue', game, stake: 200 });
    const m = await C.until(x => x.t === 'match', 5000); ok(m.players.length === 8 && m.state.full, '8 Plätze, volle Welt beim Start');
    let deltas = 0, bytes = 0; const h2 = x => { if (x.t === 'state' && x.state.ev) { deltas++; bytes += JSON.stringify(x).length; } }; C.handlers.push(h2);
    await new Promise(r => setTimeout(r, 4500)); C.send({ t: 'move', data: { cash: true } });
    e = await C.until(x => x.t === 'end'); C.handlers.splice(C.handlers.indexOf(h2), 1);
    ok(e.net >= -200 && e.net <= 1600 && await wallet.balance(1) === before + e.net, `${e.result}: ${e.reason} (${e.net} Cent), Guthaben stimmt`);
    ok(deltas > 5, `${deltas} Updates, im Schnitt ${Math.round(bytes / Math.max(1, deltas))} Bytes`);
  }
  await new Promise(r => setTimeout(r, 500));
  const au = await wallet.audit(); ok(au.ok, 'Kassenprüfung in Ordnung');
  console.log('\nArena-Tests bestanden.'); C.ws.close(); server.close(); await close(); process.exit(0);
})().catch(e => { console.error('FEHLER:', e); process.exit(1); });
