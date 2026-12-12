// Duell – PvP-Prototyp. Start: npm start  (Port über PORT, Admin-Passwort über ADMIN_PASSWORD)
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { init, q, one, val, settings, setSetting, adminLog } = require('./db');
const auth = require('./auth');
const wallet = require('./wallet');
const payments = require('./payments');
const flags = require('./flags');
const mm = require('./matchmaking');
const GAMES = require('./games');

const PORT = +process.env.PORT || 3000;
let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) { ADMIN_PASSWORD = crypto.randomBytes(9).toString('base64url'); console.log(`\n  Kein ADMIN_PASSWORD gesetzt. Einmaliges Admin-Passwort: ${ADMIN_PASSWORD}\n`); }

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '50kb' }));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' }); next(); });
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

const ip = req => (req.ip || '').replace('::ffff:', '');
const wrap = fn => async (req, res) => { try { const r = await fn(req, res); if (!res.headersSent) res.json(r ?? { ok: true }); } catch (e) { res.status(e.status || 400).json({ error: e.message }); } };
const bearer = req => (req.headers.authorization || '').replace(/^Bearer /, '');

// Einfache Bremse gegen Passwort-Raten
const tries = new Map();
const throttle = key => { const now = Date.now(), t = (tries.get(key) || []).filter(x => now - x < 60000); t.push(now); tries.set(key, t); if (t.length > 10) throw Object.assign(new Error('Zu viele Versuche – bitte 1 Minute warten'), { status: 429 }); };

// ---------------- Spieler-API ----------------
const player = async (req, res, next) => { try { const u = await auth.userByToken(bearer(req)); if (!u) return res.status(401).json({ error: 'Nicht angemeldet' }); req.user = u; next(); } catch (e) { res.status(500).json({ error: 'Datenbank nicht erreichbar' }); } };
// Baut WHERE-Bedingungen mit $1, $2 … zusammen
const where = () => { const w = [], p = []; return { add(cond, v) { p.push(v); w.push(cond.replace('?', '$' + p.length)); }, sql() { return w.length ? 'WHERE ' + w.join(' AND ') : ''; }, p, next() { return '$' + (p.length + 1); } }; };

// Für den Hoster: zeigt, dass der Server läuft
app.get('/healthz', (req, res) => res.type('text').send('ok'));
app.get('/api/config', wrap(() => { const s = settings(); return { stakes: s.stakes, games: s.games.map(g => ({ id: g, name: GAMES[g]?.name, multi: !!GAMES[g]?.realtime && GAMES[g].maxPlayers > 2, live: !!GAMES[g]?.realtime, variable: !!GAMES[g]?.variable, max: GAMES[g]?.maxPlayers || 2 })).filter(g => g.name), bot_fill: s.bot_fill, bot_fill_seconds: s.bot_fill_seconds, maintenance: s.maintenance, min_deposit: s.min_deposit, max_deposit: s.max_deposit, online: mm.snapshot().online }; }));
app.post('/api/register', wrap(async req => { throttle('reg:' + ip(req)); return { token: await auth.register(req.body, ip(req)) }; }));
app.post('/api/login', wrap(async req => { throttle('login:' + ip(req)); return { token: await auth.login(req.body, ip(req)) }; }));
app.post('/api/logout', player, wrap(req => auth.logout(bearer(req)).then(() => ({ ok: true }))));
// Profil mit Bilanz, Siegen und Liga für die Lobby
app.get('/api/me', player, wrap(async req => {
  const id = req.user.id;
  const st = await one(`SELECT COUNT(*) FILTER (WHERE m.status='finished')::int games, COUNT(*) FILTER (WHERE m.winner=$1)::int wins,
      COUNT(*) FILTER (WHERE m.status='finished' AND m.result<>'draw' AND m.winner IS DISTINCT FROM $1)::int losses
    FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.user_id=$1`, id);
  const net = await val(`SELECT COALESCE(SUM(amount),0)::int FROM ledger WHERE account=$1 AND type IN ('stake','payout','refund')`, 'user:' + id);
  return { user: auth.publicUser(req.user), balance: await wallet.balance(id), deposited_month: await wallet.depositedThisMonth(id), stats: { ...st, net } };
}));
app.post('/api/deposit', player, wrap(async req => { await payments.deposit(req.user, Math.round(+req.body.amount)); await mm.sendBalance(req.user.id); return { balance: await wallet.balance(req.user.id) }; }));
app.post('/api/withdraw', player, wrap(async req => {
  const amount = Math.round(+req.body.amount);
  const id = await wallet.requestWithdrawal(req.user, amount, payments.provider().name);
  await flags.onWithdrawal(req.user.id, amount); await mm.sendBalance(req.user.id);
  return { id, balance: await wallet.balance(req.user.id) };
}));
app.post('/api/limits', player, wrap(async req => {
  const v = req.body.deposit_limit_month == null || req.body.deposit_limit_month === '' ? null : Math.round(+req.body.deposit_limit_month);
  if (v != null && (!(v >= 0))) throw new Error('Ungültiges Limit');
  // Erhöhungen erst nach 7 Tagen wirksam wäre Pflicht bei Echtgeld – im Prototyp sofort, aber protokolliert
  await q('UPDATE users SET deposit_limit_month=$1 WHERE id=$2', v, req.user.id);
  adminLog('Limit geändert (Spieler)', req.user.id, { deposit_limit_month: v });
}));
app.post('/api/self-exclude', player, wrap(async req => {
  const days = Math.max(1, Math.min(3650, Math.round(+req.body.days || 0)));
  await q(`UPDATE users SET status='self_excluded', excluded_until=now() + make_interval(days => $1) WHERE id=$2`, days, req.user.id);
  adminLog('Selbstsperre', req.user.id, { days }); mm.kick(req.user.id, `Selbstsperre für ${days} Tage aktiv`);
}));
app.get('/api/history', player, wrap(async req => {
  const id = req.user.id;
  return {
    matches: (await q(`SELECT m.id,m.game,m.stake,m.result,m.reason,m.started_at,m.players,m.winner,
        CASE WHEN m.players>2 THEN (m.players-1)::text||' Gegner' ELSE (SELECT u.username FROM match_players o JOIN users u ON u.id=o.user_id WHERE o.match_id=m.id AND o.user_id<>$1 LIMIT 1) END opponent,
        (SELECT COALESCE(SUM(amount),0)::int FROM ledger WHERE match_id=m.id AND account=$2) net
      FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.user_id=$1 ORDER BY m.id DESC LIMIT 50`, id, 'user:' + id))
      .map(r => ({ ...r, outcome: r.result === 'aborted' ? 'aborted' : r.result === 'draw' ? 'draw' : r.winner === id ? 'win' : 'lose' })),
    payments: await q(`SELECT id,kind,amount,status,created_at FROM payments WHERE user_id=$1 ORDER BY id DESC LIMIT 30`, id),
    totals: await one(`SELECT
        COALESCE(SUM(CASE WHEN type='deposit' THEN amount END),0)::int deposits,
        COALESCE(SUM(CASE WHEN type IN ('withdrawal_hold','withdrawal_reversal') THEN amount END),0)::int withdrawals,
        COALESCE(SUM(CASE WHEN type IN ('stake','payout','refund') THEN amount END),0)::int games
      FROM ledger WHERE account=$1`, 'user:' + id),
  };
}));
// Bestenliste für die Lobby (nur echte Spieler)
app.get('/api/leaderboard', wrap(() => q(`SELECT username, elo FROM users WHERE NOT is_bot AND status='active' ORDER BY elo DESC, id LIMIT 10`)));

// ---------------- Admin-API ----------------
const adminTokens = new Map(); // token -> Ablaufzeit
app.post('/api/admin/login', wrap(req => {
  throttle('admin:' + ip(req));
  const a = Buffer.from(String(req.body.password || '')), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw Object.assign(new Error('Falsches Passwort'), { status: 401 });
  const t = crypto.randomBytes(32).toString('hex'); adminTokens.set(t, Date.now() + 12 * 3600e3);
  adminLog('Admin-Anmeldung', null, ip(req)); return { token: t };
}));
const admin = (req, res, next) => { const t = bearer(req) || req.query.token, exp = adminTokens.get(t); if (!exp || exp < Date.now()) return res.status(401).json({ error: 'Admin nicht angemeldet' }); next(); };
const A = express.Router(); A.use(admin); app.use('/api/admin', A);

A.get('/overview', wrap(async () => {
  const days = await q(`SELECT to_char(d,'YYYY-MM-DD') AS day,
      (SELECT COALESCE(SUM(amount),0)::int FROM ledger WHERE account='platform:fees' AND created_at::date=d) fees,
      (SELECT COUNT(*)::int FROM matches WHERE started_at::date=d AND status='finished') matches,
      (SELECT COALESCE(SUM(stake*players),0)::int FROM matches WHERE started_at::date=d AND status='finished') volume,
      (SELECT COALESCE(SUM(amount),0)::int FROM payments WHERE kind='deposit' AND status='succeeded' AND created_at::date=d) deposits
    FROM (SELECT gs::date AS d FROM generate_series(current_date - 13, current_date, interval '1 day') gs) x ORDER BY d`);
  const byGame = await q(`SELECT game, COUNT(*)::int n, COALESCE(SUM(stake*players),0)::int volume, COUNT(*) FILTER (WHERE bots>0)::int with_bots, COALESCE(SUM(fee),0)::int fees,
      ROUND(AVG(EXTRACT(EPOCH FROM ended_at-started_at)))::int avg_s, COUNT(*) FILTER (WHERE result='draw')::int draws
    FROM matches WHERE status='finished' GROUP BY game ORDER BY n DESC`);
  const n = async (sql) => (await one(sql));
  return {
    kpi: {
      users: (await n('SELECT COUNT(*)::int n FROM users WHERE NOT is_bot')).n,
      users_today: (await n(`SELECT COUNT(*)::int n FROM users WHERE NOT is_bot AND created_at::date=current_date`)).n,
      house_bots: await wallet.balanceOf(wallet.HOUSE),
      matches_today: (await n(`SELECT COUNT(*)::int n FROM matches WHERE started_at::date=current_date AND status='finished'`)).n,
      volume_today: (await n(`SELECT COALESCE(SUM(stake*players),0)::int s FROM matches WHERE started_at::date=current_date AND status='finished'`)).s,
      fees_today: (await n(`SELECT COALESCE(SUM(amount),0)::int s FROM ledger WHERE account='platform:fees' AND created_at::date=current_date`)).s,
      fees_total: await wallet.balanceOf('platform:fees'),
      player_funds: (await n(`SELECT COALESCE(SUM(amount),0)::int s FROM ledger WHERE account LIKE 'user:%'`)).s,
      escrow: (await n(`SELECT COALESCE(SUM(amount),0)::int s FROM ledger WHERE account LIKE 'escrow:%'`)).s,
      withdrawals_pending: await n(`SELECT COUNT(*)::int n, COALESCE(SUM(amount),0)::int s FROM payments WHERE kind='withdrawal' AND status='pending'`),
      flags_open: await n(`SELECT COUNT(*)::int n, COUNT(*) FILTER (WHERE severity='hoch')::int hi FROM flags WHERE status='open'`),
    },
    days, byGame, live: mm.snapshot(), audit: await wallet.audit(), settings: settings(),
  };
}));

A.get('/matches', wrap(async req => {
  const w = where();
  if (req.query.status) w.add('m.status=?', req.query.status);
  if (req.query.game) w.add('m.game=?', req.query.game);
  if (req.query.user) w.add('m.id IN (SELECT match_id FROM match_players WHERE user_id=?)', +req.query.user);
  return q(`SELECT m.id,m.game,m.stake,m.status,m.result,m.reason,m.fee,m.started_at,m.ended_at,m.p1,m.p2,m.winner,m.players,m.bots,u1.username p1n,u2.username p2n,(SELECT username FROM users WHERE id=m.winner) wn,
      ROUND(EXTRACT(EPOCH FROM COALESCE(m.ended_at,now())-m.started_at))::int secs
    FROM matches m JOIN users u1 ON u1.id=m.p1 JOIN users u2 ON u2.id=m.p2 ${w.sql()} ORDER BY m.id DESC LIMIT ${w.next()}`, ...w.p, Math.min(500, +req.query.limit || 100));
}));
A.get('/matches/:id', wrap(async req => {
  const m = await one(`SELECT m.*,u1.username p1n,u2.username p2n FROM matches m JOIN users u1 ON u1.id=m.p1 JOIN users u2 ON u2.id=m.p2 WHERE m.id=$1`, +req.params.id);
  if (!m) throw new Error('Nicht gefunden');
  const players = await q(`SELECT mp.seat, mp.is_bot, mp.place, u.id, u.username, (SELECT COALESCE(SUM(amount),0)::int FROM ledger WHERE match_id=mp.match_id AND account='user:'||u.id AND type IN ('stake','payout','refund')) net FROM match_players mp JOIN users u ON u.id=mp.user_id WHERE mp.match_id=$1 ORDER BY COALESCE(mp.place,99), mp.seat`, m.id);
  return { players, match: { ...m, moves: JSON.parse(m.moves) }, ledger: await q('SELECT * FROM ledger WHERE match_id=$1 ORDER BY id', m.id), flags: await q('SELECT * FROM flags WHERE match_id=$1', m.id) };
}));
A.post('/matches/:id/abort', wrap(async req => { if (!await mm.abortMatch(+req.params.id)) throw new Error('Duell läuft nicht'); adminLog('Duell abgebrochen', req.params.id); }));

A.get('/users', wrap(req => {
  const qq = '%' + (req.query.q || '') + '%';
  return q(`SELECT u.id,u.username,u.age_status,u.status,u.elo,u.created_at,u.last_ip,u.deposit_limit_month,
      (SELECT COALESCE(SUM(amount),0)::int FROM ledger WHERE account='user:'||u.id) balance,
      (SELECT COUNT(*)::int FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.user_id=u.id AND m.status='finished') games,
      (SELECT COUNT(*)::int FROM matches WHERE winner=u.id) wins,
      (SELECT COALESCE(SUM(amount),0)::int FROM payments WHERE user_id=u.id AND kind='deposit' AND status='succeeded') deposits,
      (SELECT COUNT(*)::int FROM flags WHERE (user_id=u.id OR other_user_id=u.id) AND status='open') flags
    FROM users u WHERE NOT u.is_bot AND (u.username ILIKE $1 OR u.last_ip ILIKE $1 OR u.id::text=$2) ORDER BY u.id DESC LIMIT 200`, qq, req.query.q || '');
}));
A.get('/users/:id', wrap(async req => {
  const id = +req.params.id, u = await one('SELECT * FROM users WHERE id=$1', id);
  if (!u) throw new Error('Nicht gefunden');
  delete u.pw_hash; delete u.pw_salt;
  const net = await val(`SELECT COALESCE(SUM(amount),0)::int s FROM ledger WHERE account=$1 AND type IN ('stake','payout','refund')`, 'user:' + id);
  return {
    user: u, balance: await wallet.balance(id), net_games: net,
    payments: await q('SELECT * FROM payments WHERE user_id=$1 ORDER BY id DESC LIMIT 100', id),
    matches: await q(`SELECT m.id,m.game,m.stake,m.result,m.reason,m.winner,m.started_at,m.players,
      CASE WHEN m.players>2 THEN (m.players-1)::text||' Gegner'||CASE WHEN m.bots>0 THEN ' ('||m.bots::text||' Bots)' ELSE '' END ELSE (SELECT u.username FROM match_players o JOIN users u ON u.id=o.user_id WHERE o.match_id=m.id AND o.user_id<>$1 LIMIT 1) END opp
      FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.user_id=$1 ORDER BY m.id DESC LIMIT 100`, id),
    opponents: await q(`SELECT o.user_id oid, u.username name, COUNT(*)::int n, COUNT(*) FILTER (WHERE m.winner=$1)::int w
      FROM match_players mp JOIN matches m ON m.id=mp.match_id AND m.status='finished' AND m.players=2
      JOIN match_players o ON o.match_id=m.id AND o.user_id<>$1 JOIN users u ON u.id=o.user_id
      WHERE mp.user_id=$1 GROUP BY o.user_id, u.username ORDER BY n DESC LIMIT 10`, id),
    same_ip: u.last_ip ? await q('SELECT id,username FROM users WHERE last_ip=$1 AND id<>$2', u.last_ip, id) : [],
    ledger: await q('SELECT * FROM ledger WHERE account=$1 ORDER BY id DESC LIMIT 200', 'user:' + id),
    flags: await q('SELECT * FROM flags WHERE user_id=$1 OR other_user_id=$1 ORDER BY id DESC', id),
  };
}));
A.post('/users/:id/status', wrap(async req => {
  const s = req.body.status; if (!['active', 'blocked'].includes(s)) throw new Error('Ungültig');
  await q('UPDATE users SET status=$1 WHERE id=$2', s, +req.params.id);
  if (s === 'blocked') { mm.kick(+req.params.id, 'Konto gesperrt'); await q('DELETE FROM sessions WHERE user_id=$1', +req.params.id); }
  adminLog(s === 'blocked' ? 'Konto gesperrt' : 'Konto entsperrt', req.params.id, req.body.reason);
}));
A.post('/users/:id/age', wrap(async req => {
  const s = req.body.age_status; if (!['unverified', 'self_declared', 'verified', 'rejected'].includes(s)) throw new Error('Ungültig');
  await q('UPDATE users SET age_status=$1 WHERE id=$2', s, +req.params.id); adminLog('Altersstatus', req.params.id, s);
}));
A.post('/users/:id/adjust', wrap(async req => {
  const amt = Math.round(+req.body.amount); if (!amt) throw new Error('Betrag fehlt');
  await wallet.adminAdjust(+req.params.id, amt, req.body.reason); adminLog('Guthaben korrigiert', req.params.id, { amount: amt, reason: req.body.reason }); await mm.sendBalance(+req.params.id);
}));
A.post('/users/:id/note', wrap(async req => { await q('UPDATE users SET admin_note=$1 WHERE id=$2', String(req.body.note || '').slice(0, 2000), +req.params.id); adminLog('Notiz', req.params.id); }));

A.get('/ledger', wrap(req => {
  const w = where();
  if (req.query.account) w.add('account LIKE ?', req.query.account);
  if (req.query.type) w.add('type=?', req.query.type);
  return q(`SELECT * FROM ledger ${w.sql()} ORDER BY id DESC LIMIT ${w.next()}`, ...w.p, Math.min(1000, +req.query.limit || 200));
}));
A.get('/ledger.csv', wrap(async (req, res) => {
  const rows = await q('SELECT * FROM ledger ORDER BY id');
  const esc = v => v == null ? '' : v instanceof Date ? v.toISOString() : /[",;\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  res.type('text/csv').attachment('buchungen.csv').send(['id;tx;konto;user_id;betrag_cent;typ;duell;zahlung;notiz;zeit', ...rows.map(r => [r.id, r.tx, r.account, r.user_id, r.amount, r.type, r.match_id, r.payment_id, r.note, r.created_at].map(esc).join(';'))].join('\n'));
}));

A.get('/payments', wrap(req => {
  const w = where();
  if (req.query.status) w.add('p.status=?', req.query.status);
  if (req.query.kind) w.add('p.kind=?', req.query.kind);
  return q(`SELECT p.*,u.username,u.age_status,(SELECT COUNT(*)::int FROM flags f WHERE f.user_id=p.user_id AND f.status='open') flags
    FROM payments p JOIN users u ON u.id=p.user_id ${w.sql()} ORDER BY p.id DESC LIMIT 300`, ...w.p);
}));
A.post('/payments/:id/approve', wrap(async req => {
  const p = await wallet.decideWithdrawal(+req.params.id, true, req.body.note);
  const r = await payments.executePayout(p.id);
  adminLog('Auszahlung freigegeben', p.id, { amount: p.amount, user: p.user_id, provider_ok: r.ok });
}));
A.post('/payments/:id/reject', wrap(async req => { const p = await wallet.decideWithdrawal(+req.params.id, false, req.body.note); adminLog('Auszahlung abgelehnt', p.id, req.body.note); await mm.sendBalance(p.user_id); }));

A.get('/flags', wrap(req => q(`SELECT f.*,u.username,o.username other_name FROM flags f LEFT JOIN users u ON u.id=f.user_id LEFT JOIN users o ON o.id=f.other_user_id
  ${req.query.status ? 'WHERE f.status=$1' : ''} ORDER BY CASE f.severity WHEN 'hoch' THEN 0 WHEN 'mittel' THEN 1 ELSE 2 END, f.id DESC LIMIT 300`, ...(req.query.status ? [req.query.status] : []))));
A.post('/flags/:id/resolve', wrap(async req => { await q(`UPDATE flags SET status='resolved', resolved_note=$1, resolved_at=now() WHERE id=$2`, req.body.note || null, +req.params.id); adminLog('Meldung erledigt', req.params.id, req.body.note); }));

A.get('/settings', wrap(() => ({ settings: settings(), allGames: Object.values(GAMES).map(g => ({ id: g.id, name: g.name })) })));
A.post('/settings', wrap(async req => {
  const b = req.body, s = {};
  if (b.fee_pct != null) { const v = +b.fee_pct; if (!(v >= 0 && v <= 20)) throw new Error('Gebühr 0–20 %'); s.fee_pct = v; }
  if (b.stakes != null) { const v = String(b.stakes).split(',').map(x => Math.round(+x)).filter(x => x > 0); if (!v.length) throw new Error('Einsätze fehlen'); s.stakes = v.join(','); }
  if (b.games != null) { const v = [].concat(b.games).filter(g => GAMES[g]); s.games = v.join(','); }
  if (b.maintenance != null) s.maintenance = b.maintenance ? '1' : '0';
  if (b.bot_fill != null) s.bot_fill = b.bot_fill ? '1' : '0';
  for (const k of ['min_deposit', 'max_deposit', 'turn_seconds', 'queue_timeout_seconds', 'reconnect_seconds', 'bot_fill_seconds']) if (b[k] != null) { const v = Math.round(+b[k]); if (!(v > 0)) throw new Error('Ungültig: ' + k); s[k] = v; }
  for (const [k, v] of Object.entries(s)) await setSetting(k, v);
  adminLog('Einstellungen geändert', null, s);
}));
A.get('/log', wrap(() => q('SELECT * FROM admin_log ORDER BY id DESC LIMIT 300')));

// ---------------- Start ----------------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', mm.onConnection);
setInterval(() => wss.clients.forEach(ws => { if (ws.isAlive === false) return ws.terminate(); ws.isAlive = false; ws.ping(); }), 30000).unref();
wss.on('connection', ws => { ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; }); });

// Erst Datenbank vorbereiten, dann verwaiste Duelle abrechnen, dann Anfragen annehmen
const ready = init(Object.keys(GAMES)).then(() => mm.recoverOnBoot());
if (require.main === module) ready.then(() => server.listen(PORT, () => console.log(`Duell läuft auf http://localhost:${PORT}  ·  Admin: http://localhost:${PORT}/admin`)))
  .catch(e => { console.error('Start fehlgeschlagen – Datenbank nicht erreichbar?', e.message); process.exit(1); });
module.exports = { server, app, ready, setAdminPassword: p => { ADMIN_PASSWORD = p; } };
