// Test für Mehrspieler-Duelle: 1 Mensch + 5 Demo-Bots (Bombe und Sumo), danach Kassenprüfung.
const fs = require('fs'), path = require('path'), os = require('os');
const tmp = path.join(os.tmpdir(), 'duell-multi-' + Date.now() + '.sqlite');
process.env.DB_FILE = tmp; process.env.ADMIN_PASSWORD = 'test-admin-pass';
const WebSocket = require('ws');
const { server } = require('../server/index.js');
const { db, setSetting } = require('../server/db');
const wallet = require('../server/wallet');
setSetting('bot_fill_seconds', 2);
const ok = (c, m) => { if (!c) { console.error('FEHLER:', m); process.exit(1); } console.log('  ✓', m); };
let base;
const api = async (p, body, token) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const client = token => new Promise(res => { const ws = new WebSocket(base.replace('http', 'ws') + '/ws'); const c = { ws, last: null, handlers: [] }; ws.on('message', d => { const m = JSON.parse(d); c.handlers.forEach(h => h(m)); }); ws.on('open', () => { ws.send(JSON.stringify({ t: 'auth', token })); res(c); }); c.send = m => ws.send(JSON.stringify(m)); c.until = (f, ms = 150000) => new Promise((r, j) => { const h = m => { if (f(m)) { c.handlers.splice(c.handlers.indexOf(h), 1); r(m); } }; c.handlers.push(h); setTimeout(() => j(new Error('Timeout')), ms); }); });
(async () => {
  await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port;
  const tok = (await api('/api/register', { username: 'solo', password: 'passwort1', birthdate: '1990-01-01', confirm18: true })).token;
  await api('/api/deposit', { amount: 2000 }, tok);
  const C = await client(tok); await C.until(m => m.t === 'hello');
  for (const game of ['bomb', 'sumo']) {
    console.log(game === 'bomb' ? 'Bombe weitergeben' : 'Sumo-Ring');
    const before = wallet.balance(1);
    C.send({ t: 'queue', game, stake: 100 });
    const q = await C.until(m => m.t === 'queued'); ok(q.multi && q.max === 6 && q.fillIn != null, `Warteschlange: ${q.waiting}/${q.max}, Bots füllen in ${q.fillIn} s`);
    const m = await C.until(m => m.t === 'match', 6000); ok(m.players.length === 6 && m.players.filter(p => p.bot).length === 5, '5 Bots aufgefüllt: ' + m.players.map(p => p.name).join(', '));
    let leak = false, states = 0;
    C.handlers.push(msg => {
      if (msg.t !== 'state') return; states++; const s = msg.state;
      if (game === 'bomb') { if (s.timer != null && s.timer < 7) leak = true; if (s.holder === s.you && s.holdLeft === 0) { const tgt = s.players.findIndex((p, i) => p.in && i !== s.you); C.send({ t: 'move', data: { pass: tgt } }); } }
      else { const me = s.E[s.you]; if (me && me[3]) { const a = Math.atan2(-me[1], -me[0]); C.send({ t: 'move', data: { mx: Math.cos(a) * .6, my: Math.sin(a) * .6 } }); if (Math.random() < .05) { C.send({ t: 'move', data: { charge: true } }); setTimeout(() => C.send({ t: 'move', data: { charge: false } }), 300); } } }
    });
    const e = await C.until(m => m.t === 'end');
    if (e.early) await new Promise(r => setTimeout(r, 200));
    ok(['win', 'lose', 'draw'].includes(e.result), `Ende: ${e.result} (${e.reason}), Ergebnis ${e.net} Cent, ${states} Updates`);
    if (game === 'bomb') ok(!leak, 'Restzeit wird nach 3 s nicht mehr verschickt');
    ok(e.result === 'win' ? e.net === 600 - 12 - 100 : e.result === 'lose' ? e.net === -100 : true, 'Abrechnung stimmt (Pot 6,00 € − 2 % Gebühr)');
    ok(wallet.balance(1) === before + e.net, 'Guthaben passt');
    if (e.early) { const mid = db.prepare('SELECT MAX(id) id FROM matches').get().id; while (db.prepare('SELECT status FROM matches WHERE id=?').get(mid).status === 'running') await new Promise(r => setTimeout(r, 500)); }
    const bots = db.prepare('SELECT COALESCE(SUM(l.amount),0) s FROM ledger l JOIN users u ON l.account=\'user:\'||u.id WHERE u.is_bot=1').get().s;
    ok(bots === 0, 'Bot-Konten nach dem Duell wieder leer');
  }
  const at = (await api('/api/admin/login', { password: 'test-admin-pass' })).token;
  const ov = await api('/api/admin/overview', null, at); ok(ov.kpi.users === 1, 'Admin zählt Bots nicht als Spieler');
  const ms = await api('/api/admin/matches', null, at); const d = await api('/api/admin/matches/' + ms[0].id, null, at);
  ok(d.players.length === 6 && d.players.filter(p => p.is_bot).length === 5, 'Admin-Detail zeigt alle 6 Spieler');
  const hist = await api('/api/history', null, tok); ok(hist.matches.length === 2 && /Gegner/.test(hist.matches[0].opponent), 'Spieler-Verlauf zeigt Mehrspieler-Duelle');
  const au = wallet.audit(); ok(au.ok && au.total === 0, `Kassenprüfung in Ordnung (Hauskonto Bots: ${wallet.balanceOf(wallet.HOUSE)} Cent)`);
  console.log('\nMehrspieler-Tests bestanden.');
  C.ws.close(); server.close(); db.close(); for (const f of [tmp, tmp + '-wal', tmp + '-shm']) fs.rmSync(f, { force: true }); process.exit(0);
})().catch(e => { console.error('FEHLER:', e); process.exit(1); });
