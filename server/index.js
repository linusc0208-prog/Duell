// Duell – PvP-Prototyp. Start: npm start  (Port über PORT, Admin-Passwort über ADMIN_PASSWORD)
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { db, settings, setSetting, adminLog } = require('./db');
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
const player = (req, res, next) => { const u = auth.userByToken(bearer(req)); if (!u) return res.status(401).json({ error: 'Nicht angemeldet' }); req.user = u; next(); };

// Für den Hoster: zeigt, dass der Server läuft
app.get('/healthz', (req, res) => res.type('text').send('ok'));
app.get('/api/config', wrap(() => { const s = settings(); return { stakes: s.stakes, games: s.games.map(g => ({ id: g, name: GAMES[g]?.name, multi: !!GAMES[g]?.realtime, max: GAMES[g]?.maxPlayers || 2 })).filter(g => g.name), bot_fill: s.bot_fill, bot_fill_seconds: s.bot_fill_seconds, maintenance: s.maintenance, min_deposit: s.min_deposit, max_deposit: s.max_deposit }; }));
app.post('/api/register', wrap(req => { throttle('reg:' + ip(req)); return { token: auth.register(req.body, ip(req)) }; }));
app.post('/api/login', wrap(req => { throttle('login:' + ip(req)); return { token: auth.login(req.body, ip(req)) }; }));
app.post('/api/logout', player, wrap(req => auth.logout(bearer(req))));
app.get('/api/me', player, wrap(req => ({ user: auth.publicUser(req.user), balance: wallet.balance(req.user.id), deposited_month: wallet.depositedThisMonth(req.user.id) })));
app.post('/api/deposit', player, wrap(async req => { await payments.deposit(req.user, Math.round(+req.body.amount)); mm.sendBalance(req.user.id); return { balance: wallet.balance(req.user.id) }; }));
app.post('/api/withdraw', player, wrap(req => {
  const amount = Math.round(+req.body.amount);
  const id = wallet.requestWithdrawal(req.user, amount, payments.provider().name);
  flags.onWithdrawal(req.user.id, amount); mm.sendBalance(req.user.id);
  return { id, balance: wallet.balance(req.user.id) };
}));
app.post('/api/limits', player, wrap(req => {
  const v = req.body.deposit_limit_month == null || req.body.deposit_limit_month === '' ? null : Math.round(+req.body.deposit_limit_month);
  if (v != null && (!(v >= 0))) throw new Error('Ungültiges Limit');
  // Erhöhungen erst nach 7 Tagen wirksam wäre Pflicht bei Echtgeld – im Prototyp sofort, aber protokolliert
  db.prepare('UPDATE users SET deposit_limit_month=? WHERE id=?').run(v, req.user.id);
  adminLog('Limit geändert (Spieler)', req.user.id, { deposit_limit_month: v });
}));
app.post('/api/self-exclude', player, wrap(req => {
  const days = Math.max(1, Math.min(3650, Math.round(+req.body.days || 0)));
  db.prepare(`UPDATE users SET status='self_excluded', excluded_until=datetime('now', ?) WHERE id=?`).run(`+${days} day`, req.user.id);
  adminLog('Selbstsperre', req.user.id, { days }); mm.kick(req.user.id, `Selbstsperre für ${days} Tage aktiv`);
}));
app.get('/api/history', player, wrap(req => {
  const id = req.user.id;
  return {
    matches: db.prepare(`SELECT m.id,m.game,m.stake,m.result,m.reason,m.started_at,m.players,m.winner,
        CASE WHEN m.players>2 THEN (m.players-1)||' Gegner' ELSE (SELECT u.username FROM match_players o JOIN users u ON u.id=o.user_id WHERE o.match_id=m.id AND o.user_id<>? LIMIT 1) END opponent,
        (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE match_id=m.id AND account=?) net
      FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.user_id=? ORDER BY m.id DESC LIMIT 50`).all(id, 'user:' + id, id)
      .map(r => ({ ...r, outcome: r.result === 'aborted' ? 'aborted' : r.result === 'draw' ? 'draw' : r.winner === id ? 'win' : 'lose' })),
    payments: db.prepare(`SELECT id,kind,amount,status,created_at FROM payments WHERE user_id=? ORDER BY id DESC LIMIT 30`).all(id),
    totals: db.prepare(`SELECT
        COALESCE(SUM(CASE WHEN type='deposit' THEN amount END),0) deposits,
        COALESCE(SUM(CASE WHEN type IN ('withdrawal_hold','withdrawal_reversal') THEN amount END),0) withdrawals,
        COALESCE(SUM(CASE WHEN type IN ('stake','payout','refund') THEN amount END),0) games
      FROM ledger WHERE account=?`).get('user:' + id),
  };
}));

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

A.get('/overview', wrap(() => {
  const q = (sql, ...p) => db.prepare(sql).get(...p);
  const days = db.prepare(`WITH RECURSIVE d(day) AS (SELECT date('now','-13 day') UNION ALL SELECT date(day,'+1 day') FROM d WHERE day < date('now'))
    SELECT d.day,
      (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE account='platform:fees' AND date(created_at)=d.day) fees,
      (SELECT COUNT(*) FROM matches WHERE date(started_at)=d.day AND status='finished') matches,
      (SELECT COALESCE(SUM(stake*players),0) FROM matches WHERE date(started_at)=d.day AND status='finished') volume,
      (SELECT COALESCE(SUM(amount),0) FROM payments WHERE kind='deposit' AND status='succeeded' AND date(created_at)=d.day) deposits
    FROM d`).all();
  const byGame = db.prepare(`SELECT game, COUNT(*) n, COALESCE(SUM(stake*players),0) volume, SUM(bots>0) with_bots, COALESCE(SUM(fee),0) fees,
      ROUND(AVG((julianday(ended_at)-julianday(started_at))*86400)) avg_s, SUM(result='draw') draws
    FROM matches WHERE status='finished' GROUP BY game ORDER BY n DESC`).all();
  return {
    kpi: {
      users: q('SELECT COUNT(*) n FROM users WHERE is_bot=0').n,
      users_today: q(`SELECT COUNT(*) n FROM users WHERE is_bot=0 AND date(created_at)=date('now')`).n,
      house_bots: wallet.balanceOf(wallet.HOUSE),
      matches_today: q(`SELECT COUNT(*) n FROM matches WHERE date(started_at)=date('now') AND status='finished'`).n,
      volume_today: q(`SELECT COALESCE(SUM(stake*players),0) s FROM matches WHERE date(started_at)=date('now') AND status='finished'`).s,
      fees_today: q(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE account='platform:fees' AND date(created_at)=date('now')`).s,
      fees_total: wallet.balanceOf('platform:fees'),
      player_funds: q(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE account LIKE 'user:%'`).s,
      escrow: q(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE account LIKE 'escrow:%'`).s,
      withdrawals_pending: q(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM payments WHERE kind='withdrawal' AND status='pending'`),
      flags_open: q(`SELECT COUNT(*) n, SUM(severity='hoch') hi FROM flags WHERE status='open'`),
    },
    days, byGame, live: mm.snapshot(), audit: wallet.audit(), settings: settings(),
  };
}));

A.get('/matches', wrap(req => {
  const w = [], p = [];
  if (req.query.status) { w.push('m.status=?'); p.push(req.query.status); }
  if (req.query.game) { w.push('m.game=?'); p.push(req.query.game); }
  if (req.query.user) { w.push('m.id IN (SELECT match_id FROM match_players WHERE user_id=?)'); p.push(+req.query.user); }
  return db.prepare(`SELECT m.id,m.game,m.stake,m.status,m.result,m.reason,m.fee,m.started_at,m.ended_at,m.p1,m.p2,m.winner,m.players,m.bots,u1.username p1n,u2.username p2n,(SELECT username FROM users WHERE id=m.winner) wn,
      ROUND((julianday(COALESCE(m.ended_at,datetime('now')))-julianday(m.started_at))*86400) secs
    FROM matches m JOIN users u1 ON u1.id=m.p1 JOIN users u2 ON u2.id=m.p2 ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY m.id DESC LIMIT ?`).all(...p, Math.min(500, +req.query.limit || 100));
}));
A.get('/matches/:id', wrap(req => {
  const m = db.prepare(`SELECT m.*,u1.username p1n,u2.username p2n FROM matches m JOIN users u1 ON u1.id=m.p1 JOIN users u2 ON u2.id=m.p2 WHERE m.id=?`).get(+req.params.id);
  if (!m) throw new Error('Nicht gefunden');
  const players = db.prepare(`SELECT mp.seat, mp.is_bot, mp.place, u.id, u.username, (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE match_id=mp.match_id AND account='user:'||u.id AND type IN ('stake','payout','refund')) net FROM match_players mp JOIN users u ON u.id=mp.user_id WHERE mp.match_id=? ORDER BY COALESCE(mp.place,99), mp.seat`).all(m.id);
  return { players, match: { ...m, moves: JSON.parse(m.moves) }, ledger: db.prepare('SELECT * FROM ledger WHERE match_id=? ORDER BY id').all(m.id), flags: db.prepare('SELECT * FROM flags WHERE match_id=?').all(m.id) };
}));
A.post('/matches/:id/abort', wrap(req => { if (!mm.abortMatch(+req.params.id)) throw new Error('Duell läuft nicht'); adminLog('Duell abgebrochen', req.params.id); }));

A.get('/users', wrap(req => {
  const qq = '%' + (req.query.q || '') + '%';
  return db.prepare(`SELECT u.id,u.username,u.age_status,u.status,u.elo,u.created_at,u.last_ip,u.deposit_limit_month,
      (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE account='user:'||u.id) balance,
      (SELECT COUNT(*) FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.user_id=u.id AND m.status='finished') games,
      (SELECT COUNT(*) FROM matches WHERE winner=u.id) wins,
      (SELECT COALESCE(SUM(amount),0) FROM payments WHERE user_id=u.id AND kind='deposit' AND status='succeeded') deposits,
      (SELECT COUNT(*) FROM flags WHERE (user_id=u.id OR other_user_id=u.id) AND status='open') flags
    FROM users u WHERE u.is_bot=0 AND (u.username LIKE ? OR u.last_ip LIKE ? OR CAST(u.id AS TEXT)=?) ORDER BY u.id DESC LIMIT 200`).all(qq, qq, req.query.q || '');
}));
A.get('/users/:id', wrap(req => {
  const id = +req.params.id, u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) throw new Error('Nicht gefunden');
  delete u.pw_hash; delete u.pw_salt;
  const net = db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE account=? AND type IN ('stake','payout','refund')`).get('user:' + id).s;
  return {
    user: u, balance: wallet.balance(id), net_games: net,
    payments: db.prepare('SELECT * FROM payments WHERE user_id=? ORDER BY id DESC LIMIT 100').all(id),
    matches: db.prepare(`SELECT m.id,m.game,m.stake,m.result,m.reason,m.winner,m.started_at,m.players,
      CASE WHEN m.players>2 THEN (m.players-1)||' Gegner'||CASE WHEN m.bots>0 THEN ' ('||m.bots||' Bots)' ELSE '' END ELSE (SELECT u.username FROM match_players o JOIN users u ON u.id=o.user_id WHERE o.match_id=m.id AND o.user_id<>? LIMIT 1) END opp
      FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.user_id=? ORDER BY m.id DESC LIMIT 100`).all(id, id),
    opponents: db.prepare(`SELECT CASE WHEN p1=? THEN p2 ELSE p1 END oid, (SELECT username FROM users WHERE id=CASE WHEN p1=? THEN p2 ELSE p1 END) name,
      COUNT(*) n, SUM(winner=?) w FROM matches WHERE (p1=? OR p2=?) AND status='finished' GROUP BY oid ORDER BY n DESC LIMIT 10`).all(id, id, id, id, id),
    same_ip: u.last_ip ? db.prepare('SELECT id,username FROM users WHERE last_ip=? AND id<>?').all(u.last_ip, id) : [],
    ledger: db.prepare('SELECT * FROM ledger WHERE account=? ORDER BY id DESC LIMIT 200').all('user:' + id),
    flags: db.prepare('SELECT * FROM flags WHERE user_id=? OR other_user_id=? ORDER BY id DESC').all(id, id),
  };
}));
A.post('/users/:id/status', wrap(req => {
  const s = req.body.status; if (!['active', 'blocked'].includes(s)) throw new Error('Ungültig');
  db.prepare('UPDATE users SET status=? WHERE id=?').run(s, +req.params.id);
  if (s === 'blocked') { mm.kick(+req.params.id, 'Konto gesperrt'); db.prepare('DELETE FROM sessions WHERE user_id=?').run(+req.params.id); }
  adminLog(s === 'blocked' ? 'Konto gesperrt' : 'Konto entsperrt', req.params.id, req.body.reason);
}));
A.post('/users/:id/age', wrap(req => {
  const s = req.body.age_status; if (!['unverified', 'self_declared', 'verified', 'rejected'].includes(s)) throw new Error('Ungültig');
  db.prepare('UPDATE users SET age_status=? WHERE id=?').run(s, +req.params.id); adminLog('Altersstatus', req.params.id, s);
}));
A.post('/users/:id/adjust', wrap(req => {
  const amt = Math.round(+req.body.amount); if (!amt) throw new Error('Betrag fehlt');
  wallet.adminAdjust(+req.params.id, amt, req.body.reason); adminLog('Guthaben korrigiert', req.params.id, { amount: amt, reason: req.body.reason }); mm.sendBalance(+req.params.id);
}));
A.post('/users/:id/note', wrap(req => { db.prepare('UPDATE users SET admin_note=? WHERE id=?').run(String(req.body.note || '').slice(0, 2000), +req.params.id); adminLog('Notiz', req.params.id); }));

A.get('/ledger', wrap(req => {
  const w = [], p = [];
  if (req.query.account) { w.push('account LIKE ?'); p.push(req.query.account); }
  if (req.query.type) { w.push('type=?'); p.push(req.query.type); }
  return db.prepare(`SELECT * FROM ledger ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...p, Math.min(1000, +req.query.limit || 200));
}));
A.get('/ledger.csv', wrap((req, res) => {
  const rows = db.prepare('SELECT * FROM ledger ORDER BY id').all();
  const esc = v => v == null ? '' : /[",;\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  res.type('text/csv').attachment('buchungen.csv').send(['id;tx;konto;user_id;betrag_cent;typ;duell;zahlung;notiz;zeit', ...rows.map(r => [r.id, r.tx, r.account, r.user_id, r.amount, r.type, r.match_id, r.payment_id, r.note, r.created_at].map(esc).join(';'))].join('\n'));
}));

A.get('/payments', wrap(req => {
  const w = [], p = [];
  if (req.query.status) { w.push('p.status=?'); p.push(req.query.status); }
  if (req.query.kind) { w.push('p.kind=?'); p.push(req.query.kind); }
  return db.prepare(`SELECT p.*,u.username,u.age_status,(SELECT COUNT(*) FROM flags f WHERE f.user_id=p.user_id AND f.status='open') flags
    FROM payments p JOIN users u ON u.id=p.user_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY p.id DESC LIMIT 300`).all(...p);
}));
A.post('/payments/:id/approve', wrap(async req => {
  const p = wallet.decideWithdrawal(+req.params.id, true, req.body.note);
  const r = await payments.executePayout(p.id);
  adminLog('Auszahlung freigegeben', p.id, { amount: p.amount, user: p.user_id, provider_ok: r.ok });
}));
A.post('/payments/:id/reject', wrap(req => { const p = wallet.decideWithdrawal(+req.params.id, false, req.body.note); adminLog('Auszahlung abgelehnt', p.id, req.body.note); mm.sendBalance(p.user_id); }));

A.get('/flags', wrap(req => db.prepare(`SELECT f.*,u.username,o.username other_name FROM flags f LEFT JOIN users u ON u.id=f.user_id LEFT JOIN users o ON o.id=f.other_user_id
  ${req.query.status ? 'WHERE f.status=?' : ''} ORDER BY CASE f.severity WHEN 'hoch' THEN 0 WHEN 'mittel' THEN 1 ELSE 2 END, f.id DESC LIMIT 300`).all(...(req.query.status ? [req.query.status] : []))));
A.post('/flags/:id/resolve', wrap(req => { db.prepare(`UPDATE flags SET status='resolved', resolved_note=?, resolved_at=datetime('now') WHERE id=?`).run(req.body.note || null, +req.params.id); adminLog('Meldung erledigt', req.params.id, req.body.note); }));

A.get('/settings', wrap(() => ({ settings: settings(), allGames: Object.values(GAMES).map(g => ({ id: g.id, name: g.name })) })));
A.post('/settings', wrap(req => {
  const b = req.body, s = {};
  if (b.fee_pct != null) { const v = +b.fee_pct; if (!(v >= 0 && v <= 20)) throw new Error('Gebühr 0–20 %'); s.fee_pct = v; }
  if (b.stakes != null) { const v = String(b.stakes).split(',').map(x => Math.round(+x)).filter(x => x > 0); if (!v.length) throw new Error('Einsätze fehlen'); s.stakes = v.join(','); }
  if (b.games != null) { const v = [].concat(b.games).filter(g => GAMES[g]); s.games = v.join(','); }
  if (b.maintenance != null) s.maintenance = b.maintenance ? '1' : '0';
  if (b.bot_fill != null) s.bot_fill = b.bot_fill ? '1' : '0';
  for (const k of ['min_deposit', 'max_deposit', 'turn_seconds', 'queue_timeout_seconds', 'reconnect_seconds', 'bot_fill_seconds']) if (b[k] != null) { const v = Math.round(+b[k]); if (!(v > 0)) throw new Error('Ungültig: ' + k); s[k] = v; }
  for (const [k, v] of Object.entries(s)) setSetting(k, v);
  adminLog('Einstellungen geändert', null, s);
}));
A.get('/log', wrap(() => db.prepare('SELECT * FROM admin_log ORDER BY id DESC LIMIT 300').all()));

// ---------------- Start ----------------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', mm.onConnection);
setInterval(() => wss.clients.forEach(ws => { if (ws.isAlive === false) return ws.terminate(); ws.isAlive = false; ws.ping(); }), 30000).unref();
wss.on('connection', ws => { ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; }); });

mm.recoverOnBoot();
if (require.main === module) server.listen(PORT, () => console.log(`Duell läuft auf http://localhost:${PORT}  ·  Admin: http://localhost:${PORT}/admin`));
module.exports = { server, app, setAdminPassword: p => { ADMIN_PASSWORD = p; } };
