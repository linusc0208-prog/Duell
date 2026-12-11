// Automatischer Test: zwei Spieler, Einzahlung, drei Duelle, Auszahlung, Kassenprüfung.
// Start: npm test   (nutzt eine eigene Test-Datenbank)
const fs = require('fs'), path = require('path'), os = require('os');
const tmp = path.join(os.tmpdir(), 'duell-test-' + Date.now() + '.sqlite');
process.env.DB_FILE = tmp; process.env.ADMIN_PASSWORD = 'test-admin-pass';
const WebSocket = require('ws');
const { server } = require('../server/index.js');
const { db, setSetting } = require('../server/db');
const wallet = require('../server/wallet');

const ok = (c, m) => { if (!c) { console.error('FEHLER:', m); process.exit(1); } console.log('  ✓', m); };
let base;
const api = async (p, body, token) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const client = token => new Promise(res => {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws'); const c = { ws, msgs: [], waiters: [] };
  ws.on('message', d => { const m = JSON.parse(d); c.msgs.push(m); c.waiters = c.waiters.filter(w => !(w.f(m) && (w.r(m), true))); });
  ws.on('open', () => { ws.send(JSON.stringify({ t: 'auth', token })); res(c); });
  c.wait = (f, ms = 4000) => new Promise((r, j) => { const hit = c.msgs.find(f); if (hit) { c.msgs.splice(c.msgs.indexOf(hit), 1); return r(hit); } const w = { f, r: m => { c.msgs.splice(c.msgs.indexOf(m), 1); r(m); } }; c.waiters.push(w); setTimeout(() => j(new Error('Timeout')), ms); });
  c.send = m => ws.send(JSON.stringify(m));
});

(async () => {
  await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port;
  console.log('Konten und Einzahlung');
  const ta = (await api('/api/register', { username: 'anna', password: 'passwort1', birthdate: '1995-05-05', confirm18: true })).token;
  const tb = (await api('/api/register', { username: 'ben', password: 'passwort2', birthdate: '1990-01-01', confirm18: true })).token;
  let minor = null; try { await api('/api/register', { username: 'kid', password: 'passwort3', birthdate: '2012-01-01', confirm18: true }); } catch (e) { minor = e.message; }
  ok(minor && /18/.test(minor), 'Minderjährige werden abgelehnt');
  await api('/api/deposit', { amount: 2000 }, ta); await api('/api/deposit', { amount: 2000 }, tb);
  let fail = null; try { await api('/api/deposit', { amount: 1013 }, ta); } catch (e) { fail = e.message; } ok(fail, 'Fehlgeschlagene Testzahlung wird nicht gebucht');
  ok((await api('/api/me', null, ta)).balance === 2000, 'Guthaben 20,00 €');
  await api('/api/limits', { deposit_limit_month: 2500 }, ta); let lim = null; try { await api('/api/deposit', { amount: 1000 }, ta); } catch (e) { lim = e.message; } ok(lim && /Monatslimit/.test(lim), 'Monatslimit greift');

  const A = await client(ta), B = await client(tb); await A.wait(m => m.t === 'hello'); await B.wait(m => m.t === 'hello');
  const play = async (game, stake, driver) => {
    A.send({ t: 'queue', game, stake }); await A.wait(m => m.t === 'queued'); B.send({ t: 'queue', game, stake });
    const ma = await A.wait(m => m.t === 'match'), mb = await B.wait(m => m.t === 'match');
    const P = { [ma.seat]: A, [mb.seat]: B };
    await driver(P, ma, mb);
    return [await A.wait(m => m.t === 'end'), await B.wait(m => m.t === 'end')];
  };

  console.log('Vier gewinnt (1,00 €)');
  let [ea, eb] = await play('connect4', 100, async P => {
    // Spieler 1 baut in Spalte 0 vier hoch, Spieler 2 spielt Spalte 1
    for (let i = 0; i < 4; i++) { P[1].send({ t: 'move', data: { col: 0 } }); if (i < 3) { await P[2].wait(m => m.t === 'state'); P[2].send({ t: 'move', data: { col: 1 } }); await P[1].wait(m => m.t === 'state' && m.state.turn === 1); } }
  });
  const win = [ea, eb].find(e => e.result === 'win'), lose = [ea, eb].find(e => e.result === 'lose');
  ok(win && lose, 'Ein Sieger, ein Verlierer');
  ok(win.net === 96 && lose.net === -100, `Gewinner +${win.net}, Verlierer ${lose.net} (Cent) – 2 % vom Pot als Gebühr`);
  ok(wallet.balanceOf('platform:fees') === 4, 'Plattform hat 4 Cent Gebühr');

  console.log('Ungültige Züge');
  A.msgs.length = 0; B.msgs.length = 0;
  A.send({ t: 'queue', game: 'ttt', stake: 50 }); await A.wait(m => m.t === 'queued'); B.send({ t: 'queue', game: 'ttt', stake: 50 });
  const t1 = await A.wait(m => m.t === 'match'), t2 = await B.wait(m => m.t === 'match');
  const S = { [t1.seat]: A, [t2.seat]: B };
  S[2].send({ t: 'move', data: { cell: 0 } }); ok((await S[2].wait(m => m.t === 'move_error')).msg === 'Nicht dran', 'Zug außer der Reihe wird abgelehnt');
  console.log('Tic-Tac-Toe mit Verschwinden: Aufgeben');
  S[1].send({ t: 'resign' });
  const r1 = await S[1].wait(m => m.t === 'end'), r2 = await S[2].wait(m => m.t === 'end');
  ok(r1.result === 'lose' && r2.result === 'win' && r2.net === 48, 'Aufgeben = Niederlage, Gewinner +0,48 € (Pot 1,00 € minus 2 %)');

  console.log('Wort-Duell');
  A.msgs.length = 0; B.msgs.length = 0;
  const word = await new Promise(async res => {
    A.send({ t: 'queue', game: 'word', stake: 200 }); await A.wait(m => m.t === 'queued'); B.send({ t: 'queue', game: 'word', stake: 200 });
    const wa = await A.wait(m => m.t === 'match'); await B.wait(m => m.t === 'match');
    ok(wa.state.word === undefined, 'Das Lösungswort wird nicht an den Browser geschickt');
    res(wa);
  });
  A.send({ t: 'move', data: { guess: 'XYZAB' } }); const me = await A.wait(m => m.t === 'move_error'); ok(me.soft, 'Unbekanntes Wort zählt nicht als Versuch');
  A.send({ t: 'move', data: { guess: 'SPIEL' } }); const st = await A.wait(m => m.t === 'state' || m.t === 'end');
  ok(st.t === 'end' || st.state.rows.length === 1, 'Gültiger Versuch wird bewertet');
  const sb = await B.wait(m => m.t === 'state' || m.t === 'end');
  ok(sb.t === 'end' || (sb.state.opp.colors.length === 1 && !JSON.stringify(sb.state).includes('SPIEL')), 'Gegner sieht nur Farben, keine Buchstaben');
  if (st.t !== 'end') { B.send({ t: 'resign' }); }
  const we = await A.wait(m => m.t === 'end'); await B.wait(m => m.t === 'end'); ok(/^[A-Z]{5}$/.test(we.state.word), 'Nach dem Ende wird das Wort aufgedeckt: ' + we.state.word);

  console.log('Auszahlung');
  let nov = null; try { await api('/api/withdraw', { amount: 500 }, ta); } catch (e) { nov = e.message; } ok(nov && /Identität/.test(nov), 'Ohne geprüfte Identität keine Auszahlung');
  const at = (await api('/api/admin/login', { password: 'test-admin-pass' })).token;
  const uid = db.prepare(`SELECT id FROM users WHERE username='anna'`).get().id;
  await api(`/api/admin/users/${uid}/age`, { age_status: 'verified' }, at);
  const before = (await api('/api/me', null, ta)).balance;
  const w = await api('/api/withdraw', { amount: 500 }, ta); ok(w.balance === before - 500, 'Auszahlungsbetrag sofort reserviert');
  await api(`/api/admin/payments/${w.id}/approve`, { note: 'ok' }, at);
  ok(db.prepare('SELECT status FROM payments WHERE id=?').get(w.id).status === 'approved', 'Admin gibt Auszahlung frei');
  const ov = await api('/api/admin/overview', null, at);
  ok(ov.kpi.matches_today === 3 && ov.live.online === 2, `Admin-Übersicht: ${ov.kpi.matches_today} Duelle, ${ov.live.online} online`);
  console.log('Absprache-Erkennung');
  A.msgs.length = 0; B.msgs.length = 0;
  for (let i = 0; i < 3; i++) { A.send({ t: 'queue', game: 'ttt', stake: 50 }); await A.wait(m => m.t === 'queued'); B.send({ t: 'queue', game: 'ttt', stake: 50 }); await A.wait(m => m.t === 'match'); await B.wait(m => m.t === 'match'); B.send({ t: 'resign' }); await A.wait(m => m.t === 'end'); await B.wait(m => m.t === 'end'); }
  const fl = await api('/api/admin/flags?status=open', null, at);
  ok(fl.some(f => f.kind === 'Gleiche IP') && fl.some(f => f.kind === 'Häufige Paarung') && fl.some(f => f.kind === 'Verdacht Geldverschiebung'), 'Meldungen: ' + [...new Set(fl.map(f => f.kind))].join(', '));
  const au = wallet.audit(); ok(au.ok && au.total === 0, 'Kassenprüfung: Summe aller Buchungen = 0, keine negativen Konten, keine offene Treuhand');
  console.log('\nAlle Tests bestanden.');
  A.ws.close(); B.ws.close(); server.close(); db.close(); fs.rmSync(tmp, { force: true }); fs.rmSync(tmp + '-wal', { force: true }); fs.rmSync(tmp + '-shm', { force: true }); process.exit(0);
})().catch(e => { console.error('FEHLER:', e); process.exit(1); });
