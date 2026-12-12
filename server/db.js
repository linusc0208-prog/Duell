// Datenbank: PostgreSQL.
// - Mit DATABASE_URL (z. B. Supabase): echte Postgres-Datenbank, Daten bleiben bei jedem Neustart erhalten.
// - Ohne DATABASE_URL: eingebautes Postgres (PGlite) im Ordner ./data – praktisch für lokale Tests,
//   auf Render Free aber NICHT dauerhaft (der Ordner wird bei jedem Neustart gelöscht).
const path = require('path');

let driver = null;   // { query(sql, params) → rows, tx(fn) }
let kind = '';

async function connect() {
  if (driver) return driver;
  if (process.env.DATABASE_URL) {
    const { Pool, types } = require('pg');
    types.setTypeParser(20, v => parseInt(v, 10));      // bigint → Zahl
    types.setTypeParser(1700, v => parseFloat(v));      // numeric → Zahl
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'off' ? false : { rejectUnauthorized: false }, max: 5 });
    pool.on('error', e => console.error('DB-Verbindung:', e.message));
    driver = {
      query: async (sql, p) => (await pool.query(sql, p)).rows,
      tx: async fn => { const c = await pool.connect(); try { await c.query('BEGIN'); const r = await fn({ query: async (s, p) => (await c.query(s, p)).rows }); await c.query('COMMIT'); return r; } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); } },
      close: () => pool.end(),
    };
    kind = 'postgres';
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    const dir = process.env.DB_DIR === 'memory' ? undefined : (process.env.DB_DIR || path.join(__dirname, '..', 'data'));
    const g = new PGlite(dir);
    driver = {
      query: async (sql, p) => (await g.query(sql, p)).rows,
      tx: fn => g.transaction(t => fn({ query: async (s, p) => (await t.query(s, p)).rows })),
      close: () => g.close(),
    };
    kind = dir ? 'pglite:' + dir : 'pglite:memory';
  }
  return driver;
}

// Abfragen. Platzhalter: $1, $2, …
const q = async (sql, ...p) => (await connect()).query(sql, p);
const one = async (sql, ...p) => (await q(sql, ...p))[0];
const val = async (sql, ...p) => { const r = await one(sql, ...p); return r ? Object.values(r)[0] : undefined; };
// Transaktion: fn bekommt { q, one, val } für Abfragen innerhalb derselben Transaktion
const tx = async fn => (await connect()).tx(t => {
  const tq = async (sql, ...p) => t.query(sql, p);
  return fn({ q: tq, one: async (s, ...p) => (await tq(s, ...p))[0], val: async (s, ...p) => { const r = (await tq(s, ...p))[0]; return r ? Object.values(r)[0] : undefined; } });
});
// Alle Geldbewegungen laufen nacheinander (ein Server-Prozess) – so kann nichts doppelt ausgegeben werden
let chain = Promise.resolve();
const serial = fn => { const r = chain.then(fn, fn); chain = r.catch(() => {}); return r; };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  pw_salt TEXT NOT NULL,
  birthdate TEXT,
  age_status TEXT NOT NULL DEFAULT 'unverified',
  status TEXT NOT NULL DEFAULT 'active',
  excluded_until TIMESTAMPTZ,
  deposit_limit_month INTEGER,
  elo INTEGER NOT NULL DEFAULT 1000,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  last_ip TEXT,
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_name ON users (lower(username));
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Doppelte Buchführung: jede Buchung besteht aus Einträgen, deren Summe 0 ergibt.
CREATE TABLE IF NOT EXISTS ledger (
  id SERIAL PRIMARY KEY,
  tx TEXT NOT NULL,
  account TEXT NOT NULL,
  user_id INTEGER,
  amount INTEGER NOT NULL,
  type TEXT NOT NULL,
  match_id INTEGER,
  payment_id INTEGER,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ledger_account ON ledger(account);
CREATE INDEX IF NOT EXISTS ledger_match ON ledger(match_id);
CREATE TABLE IF NOT EXISTS matches (
  id SERIAL PRIMARY KEY,
  game TEXT NOT NULL,
  stake INTEGER NOT NULL,
  p1 INTEGER NOT NULL REFERENCES users(id),
  p2 INTEGER NOT NULL REFERENCES users(id),
  ip1 TEXT, ip2 TEXT,
  players INTEGER NOT NULL DEFAULT 2,
  bots INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  result TEXT,
  winner INTEGER,
  reason TEXT,
  fee INTEGER NOT NULL DEFAULT 0,
  moves TEXT NOT NULL DEFAULT '[]',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS match_players (
  match_id INTEGER NOT NULL REFERENCES matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat INTEGER NOT NULL,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  place INTEGER,
  PRIMARY KEY (match_id, seat)
);
CREATE INDEX IF NOT EXISTS mp_user ON match_players(user_id);
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT,
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS flags (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'mittel',
  user_id INTEGER, other_user_id INTEGER, match_id INTEGER,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  resolved_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS settings ( key TEXT PRIMARY KEY, value TEXT NOT NULL );
CREATE TABLE IF NOT EXISTS admin_log (
  id SERIAL PRIMARY KEY,
  action TEXT NOT NULL, target TEXT, detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);`;

const DEFAULTS = {
  fee_pct: '2',                         // Gebühr in % vom Pot
  stakes: '50,100,200,500,1000',        // Einsätze in Cent
  games: 'connect4,ttt,word,bomb,sumo,nerve,foo,dare', // aktive Online-Spiele
  games_known: '',                      // intern: welche Spiele der Server schon kennt (neue werden automatisch aktiviert)
  bot_fill: '1',                        // DEMO: Gruppen nach Wartezeit mit Bots auffüllen (bei Echtgeld AUS!)
  bot_fill_seconds: '5',
  maintenance: '0',
  min_deposit: '500',
  max_deposit: '50000',
  turn_seconds: '20',
  queue_timeout_seconds: '60',
  reconnect_seconds: '30',
};
let cache = { ...DEFAULTS };

async function init(allGames = []) {
  await connect();
  for (const stmt of SCHEMA.split(';').map(s => s.trim()).filter(Boolean)) await q(stmt);
  for (const [k, v] of Object.entries(DEFAULTS)) await q('INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', k, v);
  await reloadSettings();
  // Neue Spiele aus einem Update automatisch freischalten – im Admin abgeschaltete bleiben aus
  const BEFORE = 'connect4,ttt,word,bomb,sumo'; // Spiele, die es vor dieser Regel schon gab
  const known = (cache.games_known || BEFORE).split(','), active = cache.games.split(',').filter(Boolean);
  const fresh = allGames.filter(g => !known.includes(g) && !active.includes(g));
  if (fresh.length) await setSetting('games', [...active, ...fresh].join(','));
  await setSetting('games_known', [...new Set([...known, ...allGames])].join(','));
  console.log('Datenbank:', kind);
}
async function reloadSettings() { const o = { ...DEFAULTS }; for (const r of await q('SELECT key,value FROM settings')) o[r.key] = r.value; cache = o; }
const setSetting = async (k, v) => { await q('INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=excluded.value', k, String(v)); cache[k] = String(v); };
// Einstellungen aus dem Speicher (werden beim Start und bei jeder Änderung geladen)
const settings = () => {
  const o = cache;
  return {
    fee_pct: +o.fee_pct, stakes: o.stakes.split(',').map(Number).filter(Boolean),
    games: o.games.split(',').filter(Boolean), maintenance: o.maintenance === '1',
    min_deposit: +o.min_deposit, max_deposit: +o.max_deposit, turn_seconds: +o.turn_seconds,
    queue_timeout_seconds: +o.queue_timeout_seconds, reconnect_seconds: +o.reconnect_seconds,
    bot_fill: o.bot_fill === '1', bot_fill_seconds: +o.bot_fill_seconds,
  };
};
const adminLog = (action, target, detail) =>
  q('INSERT INTO admin_log(action,target,detail) VALUES ($1,$2,$3)', action, target == null ? null : String(target), detail == null ? null : (typeof detail === 'string' ? detail : JSON.stringify(detail))).catch(e => console.error('Protokoll:', e.message));
const close = async () => { if (driver) await driver.close(); driver = null; };

module.exports = { init, q, one, val, tx, serial, settings, setSetting, adminLog, close, kind: () => kind };
