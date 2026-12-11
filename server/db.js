// Datenbank (SQLite für den Prototyp – für Produktion auf PostgreSQL umstellen, siehe README)
const Database = require('better-sqlite3');
const path = require('path');

const file = process.env.DB_FILE || path.join(__dirname, '..', 'data.sqlite');
const db = new Database(file);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  pw_hash TEXT NOT NULL,
  pw_salt TEXT NOT NULL,
  birthdate TEXT,
  age_status TEXT NOT NULL DEFAULT 'unverified',      -- unverified | self_declared | verified | rejected
  status TEXT NOT NULL DEFAULT 'active',              -- active | blocked | self_excluded
  excluded_until TEXT,
  deposit_limit_month INTEGER,                        -- Cent, vom Spieler selbst gesetzt
  elo INTEGER NOT NULL DEFAULT 1000,
  last_ip TEXT,
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Doppelte Buchführung: jede Buchung besteht aus Einträgen, deren Summe 0 ergibt.
-- Konten: user:<id> | escrow:<matchId> | platform:fees | external:<provider> | hold:withdrawal:<paymentId> | adjust:admin
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tx TEXT NOT NULL,
  account TEXT NOT NULL,
  user_id INTEGER,
  amount INTEGER NOT NULL,
  type TEXT NOT NULL,
  match_id INTEGER,
  payment_id INTEGER,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ledger_account ON ledger(account);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  stake INTEGER NOT NULL,
  p1 INTEGER NOT NULL REFERENCES users(id),
  p2 INTEGER NOT NULL REFERENCES users(id),
  ip1 TEXT, ip2 TEXT,
  status TEXT NOT NULL DEFAULT 'running',             -- running | finished | aborted
  result TEXT,                                        -- p1 | p2 | draw | aborted
  winner INTEGER,
  reason TEXT,
  fee INTEGER NOT NULL DEFAULT 0,
  moves TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                                 -- deposit | withdrawal
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,                               -- pending | succeeded | failed | approved | rejected
  provider TEXT NOT NULL,
  provider_ref TEXT,
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'mittel',            -- niedrig | mittel | hoch
  user_id INTEGER, other_user_id INTEGER, match_id INTEGER,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  resolved_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS match_players (
  match_id INTEGER NOT NULL REFERENCES matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat INTEGER NOT NULL,
  is_bot INTEGER NOT NULL DEFAULT 0,
  place INTEGER,                                      -- 1 = Sieger, bei Mehrspieler: Reihenfolge des Ausscheidens
  PRIMARY KEY (match_id, seat)
);
CREATE INDEX IF NOT EXISTS mp_user ON match_players(user_id);
CREATE TABLE IF NOT EXISTS settings ( key TEXT PRIMARY KEY, value TEXT NOT NULL );
CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL, target TEXT, detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
// Spalten nachrüsten, falls die Datenbank aus einer älteren Version stammt
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
if (!cols('users').includes('is_bot')) db.exec(`ALTER TABLE users ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0`);
if (!cols('matches').includes('players')) db.exec(`ALTER TABLE matches ADD COLUMN players INTEGER NOT NULL DEFAULT 2`);
if (!cols('matches').includes('bots')) db.exec(`ALTER TABLE matches ADD COLUMN bots INTEGER NOT NULL DEFAULT 0`);

const DEFAULTS = {
  fee_pct: '2',                         // Gebühr in % vom Pot
  stakes: '50,100,200,500,1000',        // Einsätze in Cent
  games: 'connect4,ttt,word,bomb,sumo', // aktive Spiele
  bot_fill: '1',                        // DEMO: Gruppen nach Wartezeit mit Bots auffüllen (bei Echtgeld AUS!)
  bot_fill_seconds: '5',                // so lange wird auf echte Mitspieler gewartet
  maintenance: '0',                     // 1 = keine neuen Duelle
  min_deposit: '500',
  max_deposit: '50000',
  turn_seconds: '20',
  queue_timeout_seconds: '60',
  reconnect_seconds: '30',
};
const ins = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
for (const [k, v] of Object.entries(DEFAULTS)) ins.run(k, v);

const getSetting = k => (db.prepare('SELECT value FROM settings WHERE key=?').get(k) || {}).value ?? DEFAULTS[k];
const setSetting = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
const settings = () => {
  const o = { ...DEFAULTS };
  for (const r of db.prepare('SELECT key,value FROM settings').all()) o[r.key] = r.value;
  return {
    fee_pct: +o.fee_pct, stakes: o.stakes.split(',').map(Number).filter(Boolean),
    games: o.games.split(',').filter(Boolean), maintenance: o.maintenance === '1',
    min_deposit: +o.min_deposit, max_deposit: +o.max_deposit, turn_seconds: +o.turn_seconds,
    queue_timeout_seconds: +o.queue_timeout_seconds, reconnect_seconds: +o.reconnect_seconds,
    bot_fill: o.bot_fill === '1', bot_fill_seconds: +o.bot_fill_seconds,
  };
};
const adminLog = (action, target, detail) =>
  db.prepare('INSERT INTO admin_log(action,target,detail) VALUES(?,?,?)').run(action, target == null ? null : String(target), detail == null ? null : (typeof detail === 'string' ? detail : JSON.stringify(detail)));

module.exports = { db, getSetting, setSetting, settings, adminLog };
