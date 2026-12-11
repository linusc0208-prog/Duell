// Konten und Sitzungen. Passwörter mit scrypt gehasht.
const crypto = require('crypto');
const { db } = require('./db');

const hash = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const ageOf = birth => { const b = new Date(birth), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--; return a; };

function register({ username, password, birthdate, confirm18 }, ip) {
  username = String(username || '').trim();
  if (!/^[A-Za-z0-9_.-]{3,20}$/.test(username)) throw new Error('Name: 3–20 Zeichen, nur Buchstaben, Zahlen, _ . -');
  if (String(password || '').length < 8) throw new Error('Passwort: mindestens 8 Zeichen');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthdate || '') || isNaN(new Date(birthdate))) throw new Error('Geburtsdatum fehlt');
  if (ageOf(birthdate) < 18) throw new Error('Du musst mindestens 18 Jahre alt sein');
  if (!confirm18) throw new Error('Bitte bestätige, dass du volljährig bist');
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw new Error('Name ist vergeben');
  const salt = crypto.randomBytes(16).toString('hex');
  // age_status 'self_declared': selbst angegeben. 'verified' erst nach echter Ausweisprüfung (KYC-Anbieter) – Platzhalter.
  const id = db.prepare(`INSERT INTO users(username,pw_hash,pw_salt,birthdate,age_status,last_ip) VALUES (?,?,?,?,?,?)`)
    .run(username, hash(password, salt), salt, birthdate, 'self_declared', ip).lastInsertRowid;
  return session(id, ip);
}
function login({ username, password }, ip) {
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(username || '').trim());
  if (!u || !crypto.timingSafeEqual(Buffer.from(hash(String(password || ''), u.pw_salt), 'hex'), Buffer.from(u.pw_hash, 'hex'))) throw new Error('Name oder Passwort falsch');
  if (u.status === 'blocked') throw new Error('Konto gesperrt – bitte Support kontaktieren');
  db.prepare('UPDATE users SET last_ip=? WHERE id=?').run(ip, u.id);
  return session(u.id, ip);
}
function session(userId, ip) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token,user_id,ip) VALUES (?,?,?)').run(token, userId, ip);
  return token;
}
function userByToken(token) {
  if (!token) return null;
  const s = db.prepare('SELECT user_id FROM sessions WHERE token=?').get(token);
  if (!s) return null;
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id);
  // Abgelaufene Selbstsperre automatisch aufheben
  if (u && u.status === 'self_excluded' && u.excluded_until && new Date(u.excluded_until + 'Z') < new Date()) {
    db.prepare(`UPDATE users SET status='active', excluded_until=NULL WHERE id=?`).run(u.id); u.status = 'active';
  }
  return u;
}
const logout = token => db.prepare('DELETE FROM sessions WHERE token=?').run(token);
const publicUser = u => u && ({ id: u.id, username: u.username, age_status: u.age_status, status: u.status, excluded_until: u.excluded_until, deposit_limit_month: u.deposit_limit_month, elo: u.elo });

module.exports = { register, login, logout, userByToken, publicUser };
