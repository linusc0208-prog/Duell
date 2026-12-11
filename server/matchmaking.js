// Echtzeit-Teil: WebSocket-Verbindungen, Warteschlangen, laufende Duelle.
// Der Server ist die einzige Wahrheit: er hält den Spielzustand, prüft jeden Zug und rechnet ab.
const { db, settings } = require('./db');
const wallet = require('./wallet');
const flags = require('./flags');
const auth = require('./auth');
const GAMES = require('./games');

const clients = new Map();   // userId -> { ws, user, ip }
const queues = new Map();    // "game:stake" -> [{ userId, since }]
const live = new Map();      // matchId -> Live-Duell
const userMatch = new Map(); // userId -> matchId

const send = (userId, msg) => { const c = clients.get(userId); if (c && c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); };
const qKey = (g, s) => `${g}:${s}`;
const inQueue = uid => { for (const [k, q] of queues) if (q.some(e => e.userId === uid)) return k; return null; };
const leaveQueue = uid => { for (const q of queues.values()) { const i = q.findIndex(e => e.userId === uid); if (i >= 0) q.splice(i, 1); } };
const name = uid => (db.prepare('SELECT username, elo FROM users WHERE id=?').get(uid) || {});

// ---------- Verbindung ----------
function onConnection(ws, req) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  let uid = null;
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    try {
      if (msg.t === 'auth') {
        const u = auth.userByToken(msg.token);
        if (!u) return ws.send(JSON.stringify({ t: 'error', msg: 'Nicht angemeldet', code: 'auth' }));
        uid = u.id;
        const old = clients.get(uid); if (old && old.ws !== ws) try { old.ws.close(4000, 'Neue Verbindung'); } catch {}
        clients.set(uid, { ws, user: u, ip });
        ws.send(JSON.stringify({ t: 'hello', user: auth.publicUser(u), balance: wallet.balance(uid) }));
        const mid = userMatch.get(uid);
        if (mid && live.has(mid)) reconnect(live.get(mid), uid);
        return;
      }
      if (!uid) return;
      if (msg.t === 'queue') return queue(uid, msg.game, +msg.stake, ip);
      if (msg.t === 'leave') { leaveQueue(uid); return send(uid, { t: 'left' }); }
      if (msg.t === 'move') return move(uid, msg.data);
      if (msg.t === 'resign') { const L = live.get(userMatch.get(uid)); if (L && L.multi) { const r = L.G.forfeit(L.state, L.seatOf[uid]); L.gone.add(uid); send(uid, { t: 'info', msg: 'Du hast aufgegeben' }); if (r && r.end !== undefined) finishMulti(L, r.end, 'Letzter übrig'); } else if (L) finish(L, L.seats[1] === uid ? 'p2' : 'p1', 'Aufgegeben'); }
    } catch (e) { console.error(e); send(uid, { t: 'error', msg: e.message }); }
  });
  ws.on('close', () => {
    if (!uid) return;
    const c = clients.get(uid);
    if (c && c.ws !== ws) return;           // schon neu verbunden
    clients.delete(uid); leaveQueue(uid);
    const L = live.get(userMatch.get(uid));
    if (L) disconnected(L, uid);
  });
}

// ---------- Warteschlange ----------
function queue(uid, game, stake, ip) {
  const s = settings(), u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  const err = s.maintenance ? 'Wartungsmodus – gerade keine neuen Duelle'
    : !s.games.includes(game) || !GAMES[game] ? 'Spiel nicht verfügbar'
    : !s.stakes.includes(stake) ? 'Einsatz nicht erlaubt'
    : u.status !== 'active' ? 'Konto gesperrt oder Selbstsperre aktiv'
    : userMatch.has(uid) ? 'Du bist schon in einem Duell'
    : wallet.balance(uid) < stake ? 'Guthaben zu niedrig' : null;
  if (err) return send(uid, { t: 'error', msg: err });
  if (GAMES[game].realtime) return queueMulti(uid, game, stake, ip);
  leaveQueue(uid);
  const key = qKey(game, stake);
  if (!queues.has(key)) queues.set(key, []);
  const q = queues.get(key);
  const opp = q.find(e => e.userId !== uid);
  if (!opp) { q.push({ userId: uid, since: Date.now(), ip }); return send(uid, { t: 'queued', game, stake }); }
  q.splice(q.indexOf(opp), 1);
  start(game, stake, opp, { userId: uid, ip });
}
setInterval(() => {
  const lim = settings().queue_timeout_seconds * 1000;
  for (const [k, q] of queues) if (!(GAMES[k.split(':')[0]] || {}).realtime) for (let i = q.length - 1; i >= 0; i--)
    if (Date.now() - q[i].since > lim) { send(q[i].userId, { t: 'queue_timeout', msg: 'Kein Gegner gefunden – dein Einsatz wurde nicht gebucht' }); q.splice(i, 1); }
}, 3000).unref();

// ---------- Duell starten ----------
function start(game, stake, a, b) {
  const G = GAMES[game];
  // Zufällig, wer Spieler 1 ist (beginnt)
  const [x, y] = Math.random() < 0.5 ? [a, b] : [b, a];
  const id = db.prepare('INSERT INTO matches(game,stake,p1,p2,ip1,ip2) VALUES (?,?,?,?,?,?)').run(game, stake, x.userId, y.userId, x.ip, y.ip).lastInsertRowid;
  db.prepare('INSERT INTO match_players(match_id,user_id,seat) VALUES (?,?,1),(?,?,2)').run(id, x.userId, id, y.userId);
  try { wallet.lockStakes(id, x.userId, y.userId, stake); }
  catch (e) {
    db.prepare(`UPDATE matches SET status='aborted', result='aborted', reason=?, ended_at=datetime('now') WHERE id=?`).run('Guthaben zu niedrig', id);
    send(e.who, { t: 'error', msg: 'Guthaben zu niedrig' });
    const other = e.who === x.userId ? y : x;
    send(other.userId, { t: 'info', msg: 'Gegner konnte nicht starten – du bist wieder in der Warteschlange' });
    return queue(other.userId, game, stake, other.ip);
  }
  const L = { id, game, G, stake, seats: { 1: x.userId, 2: y.userId }, state: G.create(), moves: [], t0: Date.now(), timer: null, dc: {}, ended: false };
  live.set(id, L); userMatch.set(x.userId, id); userMatch.set(y.userId, id);
  for (const seat of [1, 2]) {
    const uid = L.seats[seat], o = name(L.seats[3 - seat]);
    send(uid, { t: 'match', matchId: id, game, gameName: G.name, stake, seat, opponent: { name: o.username, elo: o.elo }, state: G.view(L.state, seat), balance: wallet.balance(uid), turnSeconds: settings().turn_seconds });
  }
  arm(L);
}

// Zeitlimit: bei Zug-Spielen pro Zug, bei gleichzeitigen Spielen für das ganze Duell
function arm(L) {
  clearTimeout(L.timer);
  if (L.G.turnBased) {
    const sec = settings().turn_seconds; L.deadline = Date.now() + sec * 1000;
    L.timer = setTimeout(() => { const seat = L.state.turn; finish(L, seat === 1 ? 'p2' : 'p1', 'Zeit abgelaufen'); }, sec * 1000);
  } else if (!L.deadline) {
    L.deadline = L.t0 + L.G.limitMs;
    L.timer = setTimeout(() => { const r = L.G.timeout(L.state); finish(L, r.end, r.reason || 'Zeit abgelaufen'); }, L.G.limitMs);
  }
}

function move(uid, data) {
  const L = live.get(userMatch.get(uid));
  if (!L || L.ended) return;
  if (L.multi) { const r = L.G.input(L.state, L.seatOf[uid], data || {}); if (r && r.error) send(uid, { t: 'move_error', msg: r.error, soft: true }); else if (!(data && data.mx != null && data.charge == null)) L.moves.push({ ms: Date.now() - L.t0, seat: L.seatOf[uid] + 1, data }); return; }
  const seat = L.seats[1] === uid ? 1 : 2;
  const r = L.G.move(L.state, seat, data || {});
  if (r.error) return send(uid, { t: 'move_error', msg: r.error, soft: !!r.soft });
  L.moves.push({ ms: Date.now() - L.t0, seat, data });
  if (r.end) return finish(L, r.end, r.reason);
  if (L.G.turnBased) arm(L);
  broadcast(L);
}
const broadcast = L => { for (const seat of [1, 2]) send(L.seats[seat], { t: 'state', state: L.G.view(L.state, seat), deadline: L.deadline }); };

// ---------- Verbindungsabbruch ----------
function disconnected(L, uid) {
  if (L.multi) { // Im Mehrspieler-Duell läuft das Spiel weiter; die Figur steht still. Sind alle Menschen weg: Abbruch.
    L.gone.add(uid); if ([...L.humans].every(h => !clients.has(h))) L.dc.all = setTimeout(() => { if ([...L.humans].every(h => !clients.has(h))) finishMulti(L, 'aborted', 'Alle Spieler getrennt'); }, settings().reconnect_seconds * 1000);
    return;
  }
  const sec = settings().reconnect_seconds;
  const seat = L.seats[1] === uid ? 1 : 2;
  send(L.seats[3 - seat], { t: 'info', msg: `Gegner hat die Verbindung verloren – wartet ${sec} s` });
  L.dc[seat] = setTimeout(() => {
    // Beide weg → Abbruch mit voller Rückzahlung; sonst verliert, wer weg ist
    if (!clients.has(L.seats[3 - seat])) finish(L, 'aborted', 'Beide Verbindungen verloren');
    else finish(L, seat === 1 ? 'p2' : 'p1', 'Verbindung verloren');
  }, sec * 1000);
}
function reconnect(L, uid) {
  if (L.multi) { clearTimeout(L.dc.all); L.gone.delete(uid); return sendMultiStart(L, uid, true); }
  const seat = L.seats[1] === uid ? 1 : 2;
  clearTimeout(L.dc[seat]); delete L.dc[seat];
  const o = name(L.seats[3 - seat]);
  send(uid, { t: 'match', matchId: L.id, game: L.game, gameName: L.G.name, stake: L.stake, seat, opponent: { name: o.username, elo: o.elo }, state: L.G.view(L.state, seat), balance: wallet.balance(uid), deadline: L.deadline, resumed: true, turnSeconds: settings().turn_seconds });
  send(L.seats[3 - seat], { t: 'info', msg: 'Gegner ist wieder da' });
}

// ---------- Ende und Abrechnung ----------
function finish(L, result, reason) {
  if (L.ended) return; L.ended = true;
  clearTimeout(L.timer); Object.values(L.dc).forEach(clearTimeout);
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(L.id);
  const { fee } = wallet.settle(m, result);
  const winner = result === 'p1' ? m.p1 : result === 'p2' ? m.p2 : null;
  db.prepare(`UPDATE matches SET status=?, result=?, winner=?, reason=?, fee=?, moves=?, ended_at=datetime('now') WHERE id=?`)
    .run(result === 'aborted' ? 'aborted' : 'finished', result, winner, reason, fee, JSON.stringify(L.moves), L.id);
  if (result !== 'aborted') elo(m, result);
  if (winner) { db.prepare('UPDATE match_players SET place=1 WHERE match_id=? AND user_id=?').run(L.id, winner); db.prepare('UPDATE match_players SET place=2 WHERE match_id=? AND user_id<>?').run(L.id, winner); }
  live.delete(L.id); userMatch.delete(m.p1); userMatch.delete(m.p2);
  for (const seat of [1, 2]) {
    const uid = L.seats[seat];
    const out = result === 'aborted' ? 'aborted' : result === 'draw' ? 'draw' : (result === 'p' + seat ? 'win' : 'lose');
    const got = db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE match_id=? AND account=?`).get(L.id, 'user:' + uid).s;
    send(uid, { t: 'end', result: out, reason, net: got, state: L.G.view(L.state, seat, true), balance: wallet.balance(uid) });
  }
  try { flags.afterMatch(db.prepare('SELECT * FROM matches WHERE id=?').get(L.id)); } catch (e) { console.error('Flag-Prüfung', e); }
}
function elo(m, result) {
  const a = name(m.p1).elo, b = name(m.p2).elo, ea = 1 / (1 + 10 ** ((b - a) / 400)), sa = result === 'p1' ? 1 : result === 'p2' ? 0 : 0.5, K = 24;
  const d = Math.round(K * (sa - ea));
  db.prepare('UPDATE users SET elo=elo+? WHERE id=?').run(d, m.p1);
  db.prepare('UPDATE users SET elo=elo-? WHERE id=?').run(d, m.p2);
}

// Admin: laufendes Duell abbrechen (Einsätze zurück)
function abortMatch(id, reason = 'Vom Admin abgebrochen') {
  const L = live.get(id);
  if (L && L.multi) { finishMulti(L, 'aborted', reason); return true; }
  if (L) { finish(L, 'aborted', reason); return true; }
  const mm = db.prepare('SELECT * FROM matches WHERE id=?').get(id);
  if (mm && mm.status === 'running' && mm.players > 2) {
    const pl = db.prepare('SELECT user_id id, is_bot bot FROM match_players WHERE match_id=? ORDER BY seat').all(id).map(r => ({ id: r.id, bot: !!r.bot }));
    wallet.settleN(id, pl, 'aborted');
    db.prepare(`UPDATE matches SET status='aborted', result='aborted', reason=?, ended_at=datetime('now') WHERE id=?`).run(reason, id);
    return true;
  }
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(id);
  if (!m || m.status !== 'running') return false;
  wallet.settle(m, 'aborted');
  db.prepare(`UPDATE matches SET status='aborted', result='aborted', reason=?, ended_at=datetime('now') WHERE id=?`).run(reason, id);
  return true;
}
// Nach einem Serverneustart: verwaiste Duelle abbrechen und Einsätze zurückzahlen
function recoverOnBoot() {
  for (const m of db.prepare(`SELECT id FROM matches WHERE status='running'`).all()) abortMatch(m.id, 'Serverneustart');
}
function kick(uid, msg) { leaveQueue(uid); const c = clients.get(uid); if (c) { send(uid, { t: 'error', msg, code: 'blocked' }); try { c.ws.close(4001, 'gesperrt'); } catch {} } }

function snapshot() {
  return {
    online: clients.size,
    queues: [...queues].filter(([, q]) => q.length).map(([k, q]) => { const [game, stake] = k.split(':'); return { game, stake: +stake, waiting: q.map(e => ({ user: name(e.userId).username, userId: e.userId, seconds: Math.round((Date.now() - e.since) / 1000) })) }; }),
    live: [...live.values()].map(L => ({ id: L.id, game: L.game, stake: L.stake, p1: L.multi ? L.players.filter(p => !p.bot).map(p => p.name).join(', ') : name(L.seats[1]).username, p2: L.multi ? `${L.players.length} Spieler${L.players.some(p => p.bot) ? ', ' + L.players.filter(p => p.bot).length + ' Bots' : ''}` : name(L.seats[2]).username, seconds: Math.round((Date.now() - L.t0) / 1000), moves: L.moves.length, disconnected: L.multi ? L.gone.size > 0 : Object.keys(L.dc).length > 0 })),
  };
}

// ================= Mehrspieler (Bombe, Sumo) =================
// Wartet bot_fill_seconds auf echte Mitspieler. DEMO: danach werden freie Plätze mit Bots gefüllt.
const BOT_NAMES = ['Mia', 'Leo', 'Sam', 'Tobi', 'Ben', 'Jule', 'Nico', 'Kai', 'Lara', 'Finn', 'Emma', 'Noah'];
function freeBots(k) {
  const busy = new Set(userMatch.keys()), out = [];
  for (const b of db.prepare('SELECT id, username FROM users WHERE is_bot=1 ORDER BY id').all()) { if (!busy.has(b.id)) out.push(b); if (out.length >= k) return out; }
  while (out.length < k) { // weitere Bot-Konten anlegen (können sich nicht anmelden: kein gültiges Passwort)
    const n = db.prepare('SELECT COUNT(*) n FROM users WHERE is_bot=1').get().n, nm = `${BOT_NAMES[n % BOT_NAMES.length]}_bot${n >= BOT_NAMES.length ? Math.floor(n / BOT_NAMES.length) : ''}`;
    const id = db.prepare(`INSERT INTO users(username,pw_hash,pw_salt,age_status,is_bot,status) VALUES (?,?,?,?,1,'active')`).run(nm, '!', '!', 'verified').lastInsertRowid;
    out.push({ id, username: nm });
  }
  return out;
}
function queueMulti(uid, game, stake, ip) {
  leaveQueue(uid);
  const key = qKey(game, stake); if (!queues.has(key)) queues.set(key, []);
  const q = queues.get(key), G = GAMES[game];
  q.push({ userId: uid, since: Date.now(), ip });
  if (q.length >= G.maxPlayers) return startMulti(game, stake, q.splice(0, G.maxPlayers));
  queueInfo(key);
}
function queueInfo(key) {
  const q = queues.get(key); if (!q || !q.length) return; const [game, stake] = key.split(':'), G = GAMES[game], s = settings();
  const left = Math.max(0, Math.ceil((q[0].since + s.bot_fill_seconds * 1000 - Date.now()) / 1000));
  for (const e of q) send(e.userId, { t: 'queued', game, stake: +stake, multi: true, waiting: q.length, max: G.maxPlayers, min: G.minPlayers, fillIn: s.bot_fill ? left : null });
}
setInterval(() => {
  const s = settings();
  for (const [key, q] of queues) {
    if (!q.length) continue; const game = key.split(':')[0], G = GAMES[game]; if (!G || !G.realtime) continue;
    const waited = Date.now() - q[0].since;
    if (waited >= s.bot_fill_seconds * 1000 && (s.bot_fill || q.length >= G.minPlayers)) startMulti(game, +key.split(':')[1], q.splice(0, G.maxPlayers));
    else queueInfo(key);
  }
}, 500).unref();

function startMulti(game, stake, humans) {
  const G = GAMES[game], s = settings();
  humans = humans.filter(h => { if (wallet.balance(h.userId) < stake) { send(h.userId, { t: 'error', msg: 'Guthaben zu niedrig' }); return false; } return true; });
  if (!humans.length) return;
  const nBots = s.bot_fill ? Math.max(0, G.maxPlayers - humans.length) : 0;
  if (humans.length + nBots < G.minPlayers) { for (const h of humans) send(h.userId, { t: 'queue_timeout', msg: 'Nicht genug Mitspieler – dein Einsatz wurde nicht gebucht' }); return; }
  const bots = freeBots(nBots);
  const order = [...humans.map(h => ({ id: h.userId, bot: false, ip: h.ip })), ...bots.map(b => ({ id: b.id, bot: true, name: b.username.replace(/_bot\d*$/, '') }))].sort(() => Math.random() - .5);
  const players = order.map((p, i) => ({ ...p, seatIdx: i, name: p.bot ? p.name : name(p.id).username, sk: p.bot ? .35 + Math.random() * .4 + .15 : 1 }));
  const id = db.prepare('INSERT INTO matches(game,stake,p1,p2,ip1,ip2,players,bots) VALUES (?,?,?,?,?,?,?,?)').run(game, stake, players[0].id, players[1].id, players[0].ip || null, players[1].ip || null, players.length, nBots).lastInsertRowid;
  const ins = db.prepare('INSERT INTO match_players(match_id,user_id,seat,is_bot) VALUES (?,?,?,?)'); players.forEach(p => ins.run(id, p.id, p.seatIdx + 1, p.bot ? 1 : 0));
  try { wallet.lockStakesN(id, players, stake); }
  catch (e) { db.prepare(`UPDATE matches SET status='aborted', result='aborted', reason=?, ended_at=datetime('now') WHERE id=?`).run('Guthaben zu niedrig', id); for (const h of humans) send(h.userId, { t: 'error', msg: 'Start fehlgeschlagen: ' + e.message }); return; }
  const L = { id, game, G, stake, multi: true, players, seatOf: Object.fromEntries(players.map(p => [p.id, p.seatIdx])), humans: new Set(humans.map(h => h.userId)), gone: new Set(),
    state: G.create(players.map(p => ({ seatIdx: p.seatIdx, name: p.name, bot: p.bot, sk: p.sk }))), moves: [], t0: Date.now(), dc: {}, ended: false, n: 0, notified: new Set() };
  live.set(id, L); for (const h of humans) userMatch.set(h.userId, id); for (const b of bots) userMatch.set(b.id, id);
  for (const uid of L.humans) sendMultiStart(L, uid);
  let lastT = Date.now();
  L.timer = setInterval(() => {
    if (L.ended) return clearInterval(L.timer);
    const now = Date.now(), dt = Math.min(.1, (now - lastT) / 1000); lastT = now;
    let r; try { r = G.tick(L.state, dt); } catch (e) { console.error('Spielfehler', e); return finishMulti(L, 'aborted', 'Serverfehler'); }
    L.n++;
    if (r && r.end !== undefined) return finishMulti(L, r.end, 'Letzter übrig');
    // Ausgeschiedene Menschen sofort informieren und freigeben – ihr Ergebnis (Einsatz verloren) steht fest
    const seats = L.state.P || L.state.E;
    for (const uid of L.humans) { const sp = seats[L.seatOf[uid]]; if (sp && !sp.in && !L.notified.has(uid)) { L.notified.add(uid); userMatch.delete(uid);
      send(uid, { t: 'end', result: 'lose', early: true, reason: `Du bist raus – Platz ${sp.place || '?'} von ${L.players.length}`, net: -L.stake, state: G.view(L.state, L.seatOf[uid]), balance: wallet.balance(uid) }); } }
    if (L.n % G.sendEvery === 0 || (r && (r.event || (r.events && r.events.length)))) for (const uid of L.humans) if (!L.notified.has(uid)) send(uid, { t: 'state', state: G.view(L.state, L.seatOf[uid]), ev: r && (r.event || r.events) });
  }, 1000 / G.tickHz);
}
function sendMultiStart(L, uid, resumed) {
  send(uid, { t: 'match', matchId: L.id, game: L.game, gameName: L.G.name, stake: L.stake, multi: true, seat: L.seatOf[uid], players: L.players.map(p => ({ name: p.name, bot: p.bot })),
    opponent: { name: `${L.players.length - 1} Gegner`, elo: '' }, state: L.G.view(L.state, L.seatOf[uid]), balance: wallet.balance(uid), resumed: !!resumed });
}
function finishMulti(L, endSeat, reason) {
  if (L.ended) return; L.ended = true; clearInterval(L.timer); clearTimeout(L.dc.all);
  const winner = endSeat === 'aborted' ? 'aborted' : endSeat == null ? null : L.players[endSeat].id;
  const { fee } = wallet.settleN(L.id, L.players, winner);
  const status = winner === 'aborted' ? 'aborted' : 'finished', result = winner === 'aborted' ? 'aborted' : winner == null ? 'draw' : 'p' + (endSeat + 1);
  db.prepare(`UPDATE matches SET status=?, result=?, winner=?, reason=?, fee=?, moves=?, ended_at=datetime('now') WHERE id=?`).run(status, result, typeof winner === 'number' ? winner : null, reason, fee, JSON.stringify(L.moves.slice(0, 2000)), L.id);
  const places = (L.state.P || L.state.E || []).map(p => p.place);
  const up = db.prepare('UPDATE match_players SET place=? WHERE match_id=? AND seat=?');
  L.players.forEach((p, i) => up.run(p.id === winner ? 1 : places[i] || null, L.id, i + 1));
  live.delete(L.id); for (const p of L.players) if (userMatch.get(p.id) === L.id) userMatch.delete(p.id);
  for (const uid of L.humans) {
    if (L.notified.has(uid)) continue;
    const out = winner === 'aborted' ? 'aborted' : winner == null ? 'draw' : uid === winner ? 'win' : 'lose';
    const got = db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE match_id=? AND account=?`).get(L.id, 'user:' + uid).s;
    send(uid, { t: 'end', result: out, reason: winner && winner !== 'aborted' ? (uid === winner ? 'Du bist als Letzter übrig' : `${L.players.find(p => p.id === winner).name} ist als Letzter übrig`) : reason, net: got, state: L.G.view(L.state, L.seatOf[uid]), balance: wallet.balance(uid) });
  }
}

module.exports = { onConnection, abortMatch, recoverOnBoot, snapshot, kick, sendBalance: uid => send(uid, { t: 'balance', balance: wallet.balance(uid) }) };
