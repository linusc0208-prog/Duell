// Echtzeit-Teil: WebSocket-Verbindungen, Warteschlangen, laufende Duelle.
// Der Server ist die einzige Wahrheit: er hält den Spielzustand, prüft jeden Zug und rechnet ab.
const { q: dbq, one, val, settings } = require('./db');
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
// Namen/Elo zwischenspeichern, damit nicht bei jeder Nachricht die Datenbank gefragt wird
const names = new Map();
const name = async uid => { if (!names.has(uid)) names.set(uid, (await one('SELECT username, elo FROM users WHERE id=$1', uid)) || {}); return names.get(uid); };
const nameNow = uid => (names.get(uid) || {});
const bal = uid => wallet.balance(uid);
const bg = p => p.catch(e => console.error(e));

// ---------- Verbindung ----------
function onConnection(ws, req) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  let uid = null;
  ws.on('message', async raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    try {
      if (msg.t === 'auth') {
        const u = await auth.userByToken(msg.token);
        if (!u) return ws.send(JSON.stringify({ t: 'error', msg: 'Nicht angemeldet', code: 'auth' }));
        uid = u.id;
        const old = clients.get(uid); if (old && old.ws !== ws) try { old.ws.close(4000, 'Neue Verbindung'); } catch {}
        clients.set(uid, { ws, user: u, ip }); names.set(uid, { username: u.username, elo: u.elo });
        ws.send(JSON.stringify({ t: 'hello', user: auth.publicUser(u), balance: await bal(uid) }));
        const mid = userMatch.get(uid);
        if (mid && live.has(mid)) await reconnect(live.get(mid), uid);
        return;
      }
      if (!uid) return;
      if (msg.t === 'queue') return await queue(uid, msg.game, +msg.stake, ip);
      if (msg.t === 'leave') { leaveQueue(uid); return send(uid, { t: 'left' }); }
      if (msg.t === 'move') return await move(uid, msg.data);
      if (msg.t === 'resign') { const L = live.get(userMatch.get(uid)); if (L && L.multi) { const r = L.G.forfeit(L.state, L.seatOf[uid]); L.gone.add(uid); send(uid, { t: 'info', msg: 'Du hast aufgegeben' }); if (r && r.end !== undefined) await finishMulti(L, r.end, 'Letzter übrig'); } else if (L) await finish(L, L.seats[1] === uid ? 'p2' : 'p1', 'Aufgegeben'); }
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
const busy = new Set(); // verhindert doppeltes Anmelden, während noch geprüft wird
async function queue(uid, game, stake, ip) {
  if (busy.has(uid)) return; busy.add(uid);
  try { await queue2(uid, game, stake, ip); } finally { busy.delete(uid); }
}
async function queue2(uid, game, stake, ip) {
  const s = settings(), u = await one('SELECT * FROM users WHERE id=$1', uid);
  const err = s.maintenance ? 'Wartungsmodus – gerade keine neuen Duelle'
    : !s.games.includes(game) || !GAMES[game] ? 'Spiel nicht verfügbar'
    : !s.stakes.includes(stake) ? 'Einsatz nicht erlaubt'
    : u.status !== 'active' ? 'Konto gesperrt oder Selbstsperre aktiv'
    : userMatch.has(uid) ? 'Du bist schon in einem Duell'
    : await bal(uid) < stake ? 'Guthaben zu niedrig' : null;
  if (err) return send(uid, { t: 'error', msg: err });
  if (GAMES[game].realtime) return queueMulti(uid, game, stake, ip);
  leaveQueue(uid);
  const key = qKey(game, stake);
  if (!queues.has(key)) queues.set(key, []);
  const q = queues.get(key);
  const opp = q.find(e => e.userId !== uid);
  if (!opp) { q.push({ userId: uid, since: Date.now(), ip }); return send(uid, { t: 'queued', game, stake }); }
  q.splice(q.indexOf(opp), 1);
  await start(game, stake, opp, { userId: uid, ip });
}
setInterval(() => {
  const lim = settings().queue_timeout_seconds * 1000;
  for (const [k, q] of queues) if (!(GAMES[k.split(':')[0]] || {}).realtime) for (let i = q.length - 1; i >= 0; i--)
    if (Date.now() - q[i].since > lim) { send(q[i].userId, { t: 'queue_timeout', msg: 'Kein Gegner gefunden – dein Einsatz wurde nicht gebucht' }); q.splice(i, 1); }
}, 3000).unref();

// ---------- Duell starten ----------
async function start(game, stake, a, b) {
  const G = GAMES[game];
  // Zufällig, wer Spieler 1 ist (beginnt)
  const [x, y] = Math.random() < 0.5 ? [a, b] : [b, a];
  userMatch.set(x.userId, -1); userMatch.set(y.userId, -1); // reserviert, bis das Duell angelegt ist
  const id = await val('INSERT INTO matches(game,stake,p1,p2,ip1,ip2) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', game, stake, x.userId, y.userId, x.ip, y.ip);
  await dbq('INSERT INTO match_players(match_id,user_id,seat) VALUES ($1,$2,1),($1,$3,2)', id, x.userId, y.userId);
  try { await wallet.lockStakes(id, x.userId, y.userId, stake); }
  catch (e) {
    userMatch.delete(x.userId); userMatch.delete(y.userId);
    await dbq(`UPDATE matches SET status='aborted', result='aborted', reason=$1, ended_at=now() WHERE id=$2`, 'Guthaben zu niedrig', id);
    if (!e.who) throw e;
    send(e.who, { t: 'error', msg: 'Guthaben zu niedrig' });
    const other = e.who === x.userId ? y : x;
    send(other.userId, { t: 'info', msg: 'Gegner konnte nicht starten – du bist wieder in der Warteschlange' });
    return queue2(other.userId, game, stake, other.ip);
  }
  const L = { id, game, G, stake, seats: { 1: x.userId, 2: y.userId }, state: G.create(), moves: [], t0: Date.now(), timer: null, dc: {}, ended: false };
  live.set(id, L); userMatch.set(x.userId, id); userMatch.set(y.userId, id);
  for (const seat of [1, 2]) {
    const uid = L.seats[seat], o = await name(L.seats[3 - seat]);
    send(uid, { t: 'match', matchId: id, game, gameName: G.name, stake, seat, opponent: { name: o.username, elo: o.elo }, state: G.view(L.state, seat), balance: await bal(uid), turnSeconds: settings().turn_seconds });
  }
  arm(L);
}

// Zeitlimit: bei Zug-Spielen pro Zug, bei gleichzeitigen Spielen für das ganze Duell
function arm(L) {
  clearTimeout(L.timer);
  if (L.G.turnBased) {
    const sec = settings().turn_seconds; L.deadline = Date.now() + sec * 1000;
    L.timer = setTimeout(() => { const seat = L.state.turn; bg(finish(L, seat === 1 ? 'p2' : 'p1', 'Zeit abgelaufen')); }, sec * 1000);
  } else if (!L.deadline) {
    L.deadline = L.t0 + L.G.limitMs;
    L.timer = setTimeout(() => { const r = L.G.timeout(L.state); bg(finish(L, r.end, r.reason || 'Zeit abgelaufen')); }, L.G.limitMs);
  }
}

async function move(uid, data) {
  const L = live.get(userMatch.get(uid));
  if (!L || L.ended) return;
  if (L.multi) { const r = L.G.input(L.state, L.seatOf[uid], data || {}); if (r && r.end !== undefined) { L.moves.push({ ms: Date.now() - L.t0, seat: L.seatOf[uid] + 1, data }); return finishMulti(L, r.end, r.reason || 'Ende'); } if (r && r.error) send(uid, { t: 'move_error', msg: r.error, soft: true }); else if (!(data && (data.mx != null || data.tilt != null) && data.charge == null)) L.moves.push({ ms: Date.now() - L.t0, seat: L.seatOf[uid] + 1, data }); return; }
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
    L.gone.add(uid); if ([...L.humans].every(h => !clients.has(h))) L.dc.all = setTimeout(() => { if ([...L.humans].every(h => !clients.has(h))) bg(finishMulti(L, 'aborted', 'Alle Spieler getrennt')); }, settings().reconnect_seconds * 1000);
    return;
  }
  const sec = settings().reconnect_seconds;
  const seat = L.seats[1] === uid ? 1 : 2;
  send(L.seats[3 - seat], { t: 'info', msg: `Gegner hat die Verbindung verloren – wartet ${sec} s` });
  L.dc[seat] = setTimeout(() => {
    // Beide weg → Abbruch mit voller Rückzahlung; sonst verliert, wer weg ist
    if (!clients.has(L.seats[3 - seat])) bg(finish(L, 'aborted', 'Beide Verbindungen verloren'));
    else bg(finish(L, seat === 1 ? 'p2' : 'p1', 'Verbindung verloren'));
  }, sec * 1000);
}
async function reconnect(L, uid) {
  if (L.multi) { clearTimeout(L.dc.all); L.gone.delete(uid); if (L.G.resync) L.G.resync(L.state, L.seatOf[uid]); return sendMultiStart(L, uid, true); }
  const seat = L.seats[1] === uid ? 1 : 2;
  clearTimeout(L.dc[seat]); delete L.dc[seat];
  const o = await name(L.seats[3 - seat]);
  send(uid, { t: 'match', matchId: L.id, game: L.game, gameName: L.G.name, stake: L.stake, seat, opponent: { name: o.username, elo: o.elo }, state: L.G.view(L.state, seat), balance: await bal(uid), deadline: L.deadline, resumed: true, turnSeconds: settings().turn_seconds });
  send(L.seats[3 - seat], { t: 'info', msg: 'Gegner ist wieder da' });
}

// ---------- Ende und Abrechnung ----------
async function finish(L, result, reason) {
  if (L.ended) return; L.ended = true;
  clearTimeout(L.timer); Object.values(L.dc).forEach(clearTimeout);
  const m = await one('SELECT * FROM matches WHERE id=$1', L.id);
  const { fee } = await wallet.settle(m, result);
  const winner = result === 'p1' ? m.p1 : result === 'p2' ? m.p2 : null;
  await dbq(`UPDATE matches SET status=$1, result=$2, winner=$3, reason=$4, fee=$5, moves=$6, ended_at=now() WHERE id=$7`,
    result === 'aborted' ? 'aborted' : 'finished', result, winner, reason, fee, JSON.stringify(L.moves), L.id);
  if (result !== 'aborted') await elo(m, result);
  if (winner) await dbq('UPDATE match_players SET place=CASE WHEN user_id=$2 THEN 1 ELSE 2 END WHERE match_id=$1', L.id, winner);
  live.delete(L.id); userMatch.delete(m.p1); userMatch.delete(m.p2);
  for (const seat of [1, 2]) {
    const uid = L.seats[seat];
    const out = result === 'aborted' ? 'aborted' : result === 'draw' ? 'draw' : (result === 'p' + seat ? 'win' : 'lose');
    const got = await val(`SELECT COALESCE(SUM(amount),0)::int s FROM ledger WHERE match_id=$1 AND account=$2`, L.id, 'user:' + uid);
    send(uid, { t: 'end', result: out, reason, net: got, state: L.G.view(L.state, seat, true), balance: await bal(uid) });
  }
  try { await flags.afterMatch(await one('SELECT * FROM matches WHERE id=$1', L.id)); } catch (e) { console.error('Flag-Prüfung', e); }
}
async function elo(m, result) {
  names.delete(m.p1); names.delete(m.p2);
  const a = (await name(m.p1)).elo, b = (await name(m.p2)).elo, ea = 1 / (1 + 10 ** ((b - a) / 400)), sa = result === 'p1' ? 1 : result === 'p2' ? 0 : 0.5, K = 24;
  const d = Math.round(K * (sa - ea));
  await dbq('UPDATE users SET elo=elo+$1 WHERE id=$2', d, m.p1);
  await dbq('UPDATE users SET elo=elo-$1 WHERE id=$2', d, m.p2);
  names.delete(m.p1); names.delete(m.p2);
}

// Admin: laufendes Duell abbrechen (Einsätze zurück)
async function abortMatch(id, reason = 'Vom Admin abgebrochen') {
  const L = live.get(id);
  if (L && L.multi) { await finishMulti(L, 'aborted', reason); return true; }
  if (L) { await finish(L, 'aborted', reason); return true; }
  const m = await one('SELECT * FROM matches WHERE id=$1', id);
  if (!m || m.status !== 'running') return false;
  if (m.players > 2) {
    const pl = (await dbq('SELECT user_id id, is_bot bot FROM match_players WHERE match_id=$1 ORDER BY seat', id)).map(r => ({ id: r.id, bot: !!r.bot }));
    await wallet.settleN(id, pl, 'aborted');
  } else await wallet.settle(m, 'aborted');
  await dbq(`UPDATE matches SET status='aborted', result='aborted', reason=$1, ended_at=now() WHERE id=$2`, reason, id);
  return true;
}
// Nach einem Serverneustart: verwaiste Duelle abbrechen und Einsätze zurückzahlen
async function recoverOnBoot() {
  for (const m of await dbq(`SELECT id FROM matches WHERE status='running'`)) await abortMatch(m.id, 'Serverneustart');
}
function kick(uid, msg) { leaveQueue(uid); const c = clients.get(uid); if (c) { send(uid, { t: 'error', msg, code: 'blocked' }); try { c.ws.close(4001, 'gesperrt'); } catch {} } }

function snapshot() {
  return {
    online: clients.size,
    // Rechenlast der laufenden Echtzeit-Spiele in % eines Prozessorkerns (Render Free hat nur 10 %)
    load: Math.round([...live.values()].filter(L => L.multi).reduce((a, L) => a + (L.ms || 0) * L.G.tickHz / 10, 0) * 10) / 10,
    queues: [...queues].filter(([, q]) => q.length).map(([k, q]) => { const [game, stake] = k.split(':'); return { game, stake: +stake, waiting: q.map(e => ({ user: nameNow(e.userId).username, userId: e.userId, seconds: Math.round((Date.now() - e.since) / 1000) })) }; }),
    live: [...live.values()].map(L => ({ id: L.id, game: L.game, stake: L.stake, p1: L.multi ? L.players.filter(p => !p.bot).map(p => p.name).join(', ') : nameNow(L.seats[1]).username, p2: L.multi ? `${L.players.length} Spieler${L.players.some(p => p.bot) ? ', ' + L.players.filter(p => p.bot).length + ' Bots' : ''}` : nameNow(L.seats[2]).username, seconds: Math.round((Date.now() - L.t0) / 1000), moves: L.moves.length, disconnected: L.multi ? L.gone.size > 0 : Object.keys(L.dc).length > 0 })),
  };
}

// ================= Mehrspieler (Bombe, Sumo) =================
// Wartet bot_fill_seconds auf echte Mitspieler. DEMO: danach werden freie Plätze mit Bots gefüllt.
const BOT_NAMES = ['Mia', 'Leo', 'Sam', 'Tobi', 'Ben', 'Jule', 'Nico', 'Kai', 'Lara', 'Finn', 'Emma', 'Noah'];
async function freeBots(k) {
  const inUse = new Set(userMatch.keys()), out = [];
  if (k <= 0) return out;
  for (const b of await dbq('SELECT id, username FROM users WHERE is_bot ORDER BY id')) { if (!inUse.has(b.id)) out.push(b); if (out.length >= k) return out; }
  while (out.length < k) { // weitere Bot-Konten anlegen (können sich nicht anmelden: kein gültiges Passwort)
    const n = await val('SELECT COUNT(*)::int n FROM users WHERE is_bot'), nm = `${BOT_NAMES[n % BOT_NAMES.length]}_bot${n >= BOT_NAMES.length ? Math.floor(n / BOT_NAMES.length) : ''}`;
    const id = await val(`INSERT INTO users(username,pw_hash,pw_salt,age_status,is_bot,status) VALUES ($1,'!','!','verified',TRUE,'active') RETURNING id`, nm);
    out.push({ id, username: nm });
  }
  return out;
}
async function queueMulti(uid, game, stake, ip) {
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
    if (waited >= s.bot_fill_seconds * 1000 && (s.bot_fill || q.length >= G.minPlayers)) bg(startMulti(game, +key.split(':')[1], q.splice(0, G.maxPlayers)));
    else queueInfo(key);
  }
}, 500).unref();

async function startMulti(game, stake, humans) {
  const G = GAMES[game], s = settings();
  for (const h of humans) userMatch.set(h.userId, -1); // reserviert
  const ok = [];
  for (const h of humans) { if (await bal(h.userId) < stake) { userMatch.delete(h.userId); send(h.userId, { t: 'error', msg: 'Guthaben zu niedrig' }); } else ok.push(h); }
  humans = ok;
  if (!humans.length) return;
  const release = () => { for (const h of humans) if (userMatch.get(h.userId) === -1) userMatch.delete(h.userId); };
  const nBots = s.bot_fill ? Math.max(0, G.maxPlayers - humans.length) : 0;
  if (humans.length + nBots < G.minPlayers) { release(); for (const h of humans) send(h.userId, { t: 'queue_timeout', msg: 'Nicht genug Mitspieler – dein Einsatz wurde nicht gebucht' }); return; }
  const bots = await freeBots(nBots); for (const b of bots) userMatch.set(b.id, -1);
  const order = [...humans.map(h => ({ id: h.userId, bot: false, ip: h.ip })), ...bots.map(b => ({ id: b.id, bot: true, name: b.username.replace(/_bot\d*$/, '') }))].sort(() => Math.random() - .5);
  for (const p of order) if (!p.bot) await name(p.id);
  const players = order.map((p, i) => ({ ...p, seatIdx: i, name: p.bot ? p.name : nameNow(p.id).username, sk: p.bot ? .35 + Math.random() * .4 + .15 : 1 }));
  const id = await val('INSERT INTO matches(game,stake,p1,p2,ip1,ip2,players,bots) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', game, stake, players[0].id, players[1].id, players[0].ip || null, players[1].ip || null, players.length, bots.length);
  for (const p of players) await dbq('INSERT INTO match_players(match_id,user_id,seat,is_bot) VALUES ($1,$2,$3,$4)', id, p.id, p.seatIdx + 1, p.bot);
  try { await wallet.lockStakesN(id, players, stake); }
  catch (e) { release(); for (const b of bots) userMatch.delete(b.id); await dbq(`UPDATE matches SET status='aborted', result='aborted', reason=$1, ended_at=now() WHERE id=$2`, 'Guthaben zu niedrig', id); for (const h of humans) send(h.userId, { t: 'error', msg: 'Start fehlgeschlagen: ' + e.message }); return; }
  const L = { id, game, G, stake, multi: true, players, seatOf: Object.fromEntries(players.map(p => [p.id, p.seatIdx])), humans: new Set(humans.map(h => h.userId)), gone: new Set(),
    state: G.create(players.map(p => ({ seatIdx: p.seatIdx, name: p.name, bot: p.bot, sk: p.sk }))), moves: [], t0: Date.now(), dc: {}, ended: false, n: 0, notified: new Set() };
  live.set(id, L); for (const h of humans) userMatch.set(h.userId, id); for (const b of bots) userMatch.set(b.id, id);
  for (const uid of L.humans) await sendMultiStart(L, uid);
  // Feste Schritte: Läuft der Server mal langsamer, wird nachgeholt – das Spiel bleibt gleich schnell
  let lastT = Date.now(), acc = 0; const step = 1 / G.tickHz; L.ms = 0;
  L.timer = setInterval(() => {
    if (L.ended) return clearInterval(L.timer);
    const now = Date.now(); acc += Math.min(.3, (now - lastT) / 1000); lastT = now;
    let r = null, ev = null, steps = 0; const t1 = process.hrtime.bigint();
    while (acc >= step * .999 && steps < 5) {
      acc -= step; steps++;
      try { r = G.tick(L.state, step); } catch (e) { console.error('Spielfehler', e); return bg(finishMulti(L, 'aborted', 'Serverfehler')); }
      if (r && (r.event || (r.events && r.events.length))) ev = r.event || r.events;
      if (r && r.end !== undefined) break;
    }
    if (!steps) return;
    L.ms = L.ms * .9 + Number(process.hrtime.bigint() - t1) / 1e6 / steps * .1; // Rechenzeit pro Schritt (für die Admin-Ansicht)
    L.n++;
    if (r && r.end !== undefined) return bg(finishMulti(L, r.end, r.reason || 'Letzter übrig'));
    // Ausgeschiedene Menschen sofort informieren und freigeben – ihr Ergebnis (Einsatz verloren) steht fest
    const seats = L.state.P || L.state.E;
    for (const uid of L.humans) { const sp = seats[L.seatOf[uid]]; if (sp && !sp.in && !L.notified.has(uid)) { L.notified.add(uid); userMatch.delete(uid);
      const st = G.view(L.state, L.seatOf[uid]), info = G.early ? G.early(L.state, L.seatOf[uid], L.stake, settings().fee_pct) : { result: 'lose', net: -L.stake, reason: `Du bist raus – Platz ${sp.place || '?'} von ${L.players.length}` };
      bg(bal(uid).then(b => send(uid, { t: 'end', result: info.result, early: true, reason: info.reason, net: info.net, state: st, balance: b }))); } }
    if (L.n % G.sendEvery === 0 || ev) for (const uid of L.humans) if (!L.notified.has(uid)) send(uid, { t: 'state', state: G.view(L.state, L.seatOf[uid]), ev });
  }, 1000 / G.tickHz);
}
async function sendMultiStart(L, uid, resumed) {
  send(uid, { t: 'match', matchId: L.id, game: L.game, gameName: L.G.name, stake: L.stake, multi: true, seat: L.seatOf[uid], players: L.players.map(p => ({ name: p.name, bot: p.bot })),
    opponent: { name: `${L.players.length - 1} Gegner`, elo: '' }, state: L.G.view(L.state, L.seatOf[uid]), balance: await bal(uid), resumed: !!resumed });
}
async function finishMulti(L, endSeat, reason) {
  if (L.ended) return; L.ended = true; clearInterval(L.timer); clearTimeout(L.dc.all);
  const winner = endSeat === 'aborted' ? 'aborted' : endSeat == null ? null : L.players[endSeat].id;
  // Spiele mit Beträgen nach Spielverlauf liefern die Auszahlungen selbst (in Cent, Summe ≤ Pot)
  const payouts = winner !== 'aborted' && L.G.payouts ? L.G.payouts(L.state, L.stake, settings().fee_pct) : null;
  const { fee } = payouts ? await wallet.settlePayouts(L.id, L.players, payouts) : await wallet.settleN(L.id, L.players, winner);
  const status = winner === 'aborted' ? 'aborted' : 'finished', result = winner === 'aborted' ? 'aborted' : winner == null ? 'draw' : 'p' + (endSeat + 1);
  await dbq(`UPDATE matches SET status=$1, result=$2, winner=$3, reason=$4, fee=$5, moves=$6, ended_at=now() WHERE id=$7`, status, result, typeof winner === 'number' ? winner : null, reason, fee, JSON.stringify(L.moves.slice(0, 2000)), L.id);
  const places = (L.state.P || L.state.E || []).map(p => p.place);
  for (const [i, p] of L.players.entries()) await dbq('UPDATE match_players SET place=$1 WHERE match_id=$2 AND seat=$3', p.id === winner ? 1 : places[i] || null, L.id, i + 1);
  live.delete(L.id); for (const p of L.players) if (userMatch.get(p.id) === L.id) userMatch.delete(p.id);
  for (const uid of L.humans) {
    if (L.notified.has(uid)) continue;
    let out = winner === 'aborted' ? 'aborted' : winner == null ? 'draw' : uid === winner ? 'win' : 'lose';
    const got = await val(`SELECT COALESCE(SUM(amount),0)::int s FROM ledger WHERE match_id=$1 AND account=$2`, L.id, 'user:' + uid);
    if (payouts && out !== 'aborted') out = got > 0 ? 'win' : got < 0 ? 'lose' : 'draw'; // bei Beträgen nach Spielverlauf zählt das Geld
    const txt = L.state.endText && L.state.endText[L.seatOf[uid]];
    send(uid, { t: 'end', result: out, reason: txt || (winner && winner !== 'aborted' ? (uid === winner ? 'Du bist als Letzter übrig' : `${L.players.find(p => p.id === winner).name} ist als Letzter übrig`) : reason), net: got, state: L.G.view(L.state, L.seatOf[uid]), balance: await bal(uid) });
  }
}

module.exports = { onConnection, abortMatch, recoverOnBoot, snapshot, kick, sendBalance: async uid => send(uid, { t: 'balance', balance: await bal(uid) }), forgetName: uid => names.delete(uid) };
