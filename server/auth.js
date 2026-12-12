// Konten und Sitzungen. Passwörter mit scrypt gehasht.
const crypto = require('crypto');
const { q, one } = require('./db');

const hash = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const ageOf = birth => { const b = new Date(birth), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--; return a; };

async function register({ username, password, birthdate, confirm18 }, ip) {
  username = String(username || '').trim();
  if (!/^[A-Za-z0-9_.-]{3,20}$/.test(username)) throw new Error('Name: 3–20 Zeichen, nur Buchstaben, Zahlen, _ . -');
  if (String(password || '').length < 8) throw new Error('Passwort: mindestens 8 Zeichen');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthdate || '') || isNaN(new Date(birthdate))) throw new Error('Geburtsdatum fehlt');
  if (ageOf(birthdate) < 18) throw new Error('Du musst mindestens 18 Jahre alt sein');
  if (!confirm18) throw new Error('Bitte bestätige, dass du volljährig bist');
  if (await one('SELECT 1 FROM users WHERE lower(username)=lower($1)', username)) throw new Error('Name ist vergeben');
  const salt = crypto.randomBytes(16).toString('hex');
  // age_status 'self_declared': selbst angegeben. 'verified' erst nach echter Ausweisprüfung (KYC-Anbieter) – Platzhalter.
  let u;
  try { u = await one(`INSERT INTO users(username,pw_hash,pw_salt,birthdate,age_status,last_ip) VALUES ($1,$2,$3,$4,'self_declared',$5) RETURNING id`, username, hash(password, salt), salt, birthdate, ip); }
  catch (e) { if (e.code === '23505') throw new Error('Name ist vergeben'); throw e; }
  return session(u.id, ip);
}
async function login({ username, password }, ip) {
  const u = await one('SELECT * FROM users WHERE lower(username)=lower($1) AND NOT is_bot', String(username || '').trim());
  if (!u || !crypto.timingSafeEqual(Buffer.from(hash(String(password || ''), u.pw_salt), 'hex'), Buffer.from(u.pw_hash, 'hex'))) throw new Error('Name oder Passwort falsch');
  if (u.status === 'blocked') throw new Error('Konto gesperrt – bitte Support kontaktieren');
  await q('UPDATE users SET last_ip=$1 WHERE id=$2', ip, u.id);
  return session(u.id, ip);
}
async function session(userId, ip) {
  const token = crypto.randomBytes(32).toString('hex');
  await q('INSERT INTO sessions(token,user_id,ip) VALUES ($1,$2,$3)', token, userId, ip);
  return token;
}
async function userByToken(token) {
  if (!token) return null;
  const u = await one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=$1', token);
  // Abgelaufene Selbstsperre automatisch aufheben
  if (u && u.status === 'self_excluded' && u.excluded_until && new Date(u.excluded_until) < new Date()) {
    await q(`UPDATE users SET status='active', excluded_until=NULL WHERE id=$1`, u.id); u.status = 'active'; u.excluded_until = null;
  }
  return u || null;
}
const logout = token => q('DELETE FROM sessions WHERE token=$1', token);
const publicUser = u => u && ({ id: u.id, username: u.username, age_status: u.age_status, status: u.status, excluded_until: u.excluded_until, deposit_limit_month: u.deposit_limit_month, elo: u.elo });

module.exports = { register, login, logout, userByToken, publicUser };
