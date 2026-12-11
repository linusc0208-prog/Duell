// Auffälligkeiten erkennen: Absprachen, Mehrfachkonten, Geldwäsche-Muster, Bots.
// Die Regeln sind bewusst einfach – sie markieren nur, entscheiden tut ein Mensch in der Admin-Ansicht.
const { db } = require('./db');

function raise(kind, severity, detail, { user_id = null, other_user_id = null, match_id = null } = {}) {
  // Nicht doppelt melden: gleiche offene Meldung in den letzten 24 h
  const dup = db.prepare(`SELECT 1 FROM flags WHERE kind=? AND status='open' AND IFNULL(user_id,0)=IFNULL(?,0) AND IFNULL(other_user_id,0)=IFNULL(?,0)
    AND created_at >= datetime('now','-1 day')`).get(kind, user_id, other_user_id);
  if (dup) return;
  db.prepare('INSERT INTO flags(kind,severity,user_id,other_user_id,match_id,detail) VALUES (?,?,?,?,?,?)')
    .run(kind, severity, user_id, other_user_id, match_id, detail);
}

function afterMatch(m) {
  const [a, b] = [Math.min(m.p1, m.p2), Math.max(m.p1, m.p2)];
  // 1) Gleiche IP-Adresse bei beiden Spielern → möglicherweise dieselbe Person mit zwei Konten
  if (m.ip1 && m.ip1 === m.ip2) raise('Gleiche IP', 'hoch', `Beide Spieler kamen von ${m.ip1}`, { user_id: a, other_user_id: b, match_id: m.id });
  // 2) Dieselben zwei Konten spielen auffällig oft gegeneinander
  const n = db.prepare(`SELECT COUNT(*) n FROM matches WHERE ((p1=? AND p2=?) OR (p1=? AND p2=?)) AND started_at >= datetime('now','-1 day')`).get(a, b, b, a).n;
  if (n >= 5) raise('Häufige Paarung', n >= 10 ? 'hoch' : 'mittel', `${n} Duelle in 24 h zwischen denselben Konten`, { user_id: a, other_user_id: b, match_id: m.id });
  // 3) Schnelles Aufgeben, immer zugunsten desselben Gegners → Verdacht auf Geldverschiebung (Chip-Dumping)
  if (m.reason === 'Aufgegeben' || m.reason === 'Zeit abgelaufen' || m.reason === 'Verbindung verloren') {
    const loser = m.winner === m.p1 ? m.p2 : m.p1;
    const q = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(stake),0) s FROM matches WHERE winner=? AND ((p1=? AND p2=?) OR (p1=? AND p2=?))
      AND reason IN ('Aufgegeben','Zeit abgelaufen','Verbindung verloren') AND started_at >= datetime('now','-7 day')`).get(m.winner, a, b, b, a);
    if (q.n >= 3) raise('Verdacht Geldverschiebung', 'hoch', `${q.n}× kampflos an denselben Gegner verloren (${(q.s / 100).toFixed(2)} € Einsatz)`, { user_id: loser, other_user_id: m.winner, match_id: m.id });
  }
  // 4) Ungewöhnlich hohe Gewinnquote → möglicher Bot oder Betrug
  for (const u of [m.p1, m.p2]) {
    const s = db.prepare(`SELECT COUNT(*) n, SUM(winner=?) w FROM matches WHERE (p1=? OR p2=?) AND status='finished' AND result!='draw'`).get(u, u, u);
    if (s.n >= 20 && s.w / s.n > 0.85) raise('Sehr hohe Gewinnquote', 'niedrig', `${s.w} von ${s.n} gewonnen (${Math.round(s.w / s.n * 100)} %)`, { user_id: u });
  }
}

function onWithdrawal(userId, amount) {
  // Einzahlen und fast ohne Spielen wieder auszahlen → typisches Geldwäsche-Muster
  const dep = db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE user_id=? AND kind='deposit' AND status='succeeded' AND created_at >= datetime('now','-7 day')`).get(userId).s;
  const wag = db.prepare(`SELECT COALESCE(SUM(stake),0) s FROM matches WHERE (p1=? OR p2=?) AND started_at >= datetime('now','-7 day')`).get(userId, userId).s;
  if (dep > 0 && wag < dep * 0.5) raise('Auszahlung fast ohne Spiel', 'mittel', `7 Tage: ${(dep / 100).toFixed(2)} € eingezahlt, nur ${(wag / 100).toFixed(2)} € gespielt, ${(amount / 100).toFixed(2)} € Auszahlung beantragt`, { user_id: userId });
  if (amount >= 100000) raise('Große Auszahlung', 'mittel', `${(amount / 100).toFixed(2)} € beantragt`, { user_id: userId });
}

module.exports = { raise, afterMatch, onWithdrawal };
