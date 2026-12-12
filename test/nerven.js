// Test für die Nerven-Spiele online: Nerven-Crash, Wer nimmt den Pot?, Trau dich – gegen Demo-Bots und Mensch gegen Mensch.
process.env.DB_DIR = 'memory'; delete process.env.DATABASE_URL; process.env.ADMIN_PASSWORD = 'test-admin-pass';
const WebSocket = require('ws');
const { server, ready } = require('../server/index.js');
const { val, setSetting, close } = require('../server/db');
const wallet = require('../server/wallet');
const ok = (c, m) => { if (!c) { console.error('FEHLER:', m); process.exit(1); } console.log('  ✓', m); };
let base;
const api = async (p, body, token) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const client = token => new Promise(res => { const ws = new WebSocket(base.replace('http', 'ws') + '/ws'); const c = { ws, handlers: [] }; ws.on('message', d => { const m = JSON.parse(d); c.handlers.slice().forEach(h => h(m)); }); ws.on('open', () => { ws.send(JSON.stringify({ t: 'auth', token })); res(c); }); c.send = m => ws.send(JSON.stringify(m)); c.until = (f, ms = 90000) => new Promise((r, j) => { const err = new Error('Timeout ' + f); const h = m => { if (f(m)) { c.handlers.splice(c.handlers.indexOf(h), 1); r(m); } }; c.handlers.push(h); setTimeout(() => j(err), ms); }); });
// Spielweise eines einfachen menschlichen Spielers je Spiel
const driver = (game, C) => msg => {
  if (msg.t !== 'state') return; const s = msg.state;
  if (game === 'nerve' && s.phase === 'fly' && !s.me && (s.warn || s.t > 4)) C.send({ t: 'move', data: { exit: true } });
  if (game === 'foo' && s.phase === 'run' && s.share > .62 && s.lock === 0) C.send({ t: 'move', data: { take: true } });
  if (game === 'dare' && s.phase === 'run' && s.me.st === 'in') { C.send({ t: 'move', data: { tilt: Math.max(-1, Math.min(1, -s.me.b * 1.6 - s.me.th * .5)) } }); if (s.t > 7 && (s.op.st !== 'in' ? s.me.v > s.op.v : true)) C.send({ t: 'move', data: { exit: true } }); }
};
(async () => {
  await ready; await setSetting('bot_fill_seconds', 1); await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port;
  const reg = async n => { const t = (await api('/api/register', { username: n, password: 'passwort1', birthdate: '1990-01-01', confirm18: true })).token; await api('/api/deposit', { amount: 5000 }, t); return t; };
  const ta = await reg('anna'), tb = await reg('ben');
  const cfg = await api('/api/config'); ok(['nerve', 'foo', 'dare'].every(g => cfg.games.some(x => x.id === g)), 'Neue Spiele sind online freigeschaltet');
  const A = await client(ta); await A.until(m => m.t === 'hello'); const B = await client(tb); await B.until(m => m.t === 'hello');
  for (const game of ['nerve', 'foo', 'dare']) {
    console.log(cfg.games.find(g => g.id === game).name + ' gegen Bot');
    const before = await wallet.balance(1);
    A.send({ t: 'queue', game, stake: 200 });
    const m = await A.until(x => x.t === 'match', 5000); ok(m.players.length === 2 && m.players.some(p => p.bot), 'Bot nach Wartezeit gegenüber');
    const h = driver(game, A); A.handlers.push(h);
    const e = await A.until(x => x.t === 'end'); A.handlers.splice(A.handlers.indexOf(h), 1);
    ok(e.net >= -200 && e.net <= 200, `Ende: ${e.result} – ${e.reason} – ${e.net} Cent`);
    ok(await wallet.balance(1) === before + e.net, 'Guthaben stimmt');
  }
  console.log('Mensch gegen Mensch (Wer nimmt den Pot?)');
  A.send({ t: 'queue', game: 'foo', stake: 100 }); B.send({ t: 'queue', game: 'foo', stake: 100 });
  const ma = await A.until(x => x.t === 'match', 3000); ok(!ma.players.some(p => p.bot), 'Zwei echte Spieler gepaart');
  await A.until(x => x.t === 'state' && x.state.phase === 'run' && x.state.share > .55);
  A.send({ t: 'move', data: { take: true } });
  let ea = null; const st = await Promise.race([A.until(x => x.t === 'end', 30000).then(x => (ea = x)), new Promise(r => setTimeout(r, 400))]);
  if (!ea) { // Nadel daneben → gesperrt; dann B lässt laufen, A versucht weiter
    const h = driver('foo', A); A.handlers.push(h); ea = await A.until(x => x.t === 'end', 30000); }
  const eb = await B.until(x => x.t === 'end', 5000);
  ok(ea.net + eb.net < 0 && ea.net + eb.net >= -4, `Summe beider Ergebnisse = nur Gebühr (${ea.net} + ${eb.net} Cent)`);
  const au = await wallet.audit(); ok(au.ok, 'Kassenprüfung in Ordnung');
  console.log('\nNerven-Spiele bestanden.');
  A.ws.close(); B.ws.close(); server.close(); await close(); process.exit(0);
})().catch(e => { console.error('FEHLER:', e); process.exit(1); });
