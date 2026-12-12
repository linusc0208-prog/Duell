// Auffälligkeiten erkennen: Absprachen, Mehrfachkonten, Geldwäsche-Muster, Bots.
// Die Regeln sind bewusst einfach – sie markieren nur, entscheiden tut ein Mensch in der Admin-Ansicht.
const { q, one } = require('./db');

async function raise(kind, severity, detail, { user_id = null, other_user_id = null, match_id = null } = {}) {
  // Nicht doppelt melden: gleiche offene Meldung in den letzten 24 h
  const dup = await one(`SELECT 1 FROM flags WHERE kind=$1 AND status='open' AND COALESCE(user_id,0)=COALESCE($2::int,0) AND COALESCE(other_user_id,0)=COALESCE($3::int,0)
    AND created_at >= now() - interval '1 day'`, kind, user_id, other_user_id);
  if (dup) return;
  await q('INSERT INTO flags(kind,severity,user_id,other_user_id,match_id,detail) VALUES ($1,$2,$3,$4,$5,$6)', kind, severity, user_id, other_user_id, match_id, detail);
}

async function afterMatch(m) {
  const [a, b] = [Math.min(m.p1, m.p2), Math.max(m.p1, m.p2)];
  // 1) Gleiche IP-Adresse bei beiden Spielern → möglicherweise dieselbe Person mit zwei Konten
  if (m.ip1 && m.ip1 === m.ip2) await raise('Gleiche IP', 'hoch', `Beide Spieler kamen von ${m.ip1}`, { user_id: a, other_user_id: b, match_id: m.id });
  // 2) Dieselben zwei Konten spielen auffällig oft gegeneinander
  const { n } = await one(`SELECT COUNT(*)::int n FROM matches WHERE ((p1=$1 AND p2=$2) OR (p1=$2 AND p2=$1)) AND started_at >= now() - interval '1 day'`, a, b);
  if (n >= 5) await raise('Häufige Paarung', n >= 10 ? 'hoch' : 'mittel', `${n} Duelle in 24 h zwischen denselben Konten`, { user_id: a, other_user_id: b, match_id: m.id });
  // 3) Schnelles Aufgeben, immer zugunsten desselben Gegners → Verdacht auf Geldverschiebung (Chip-Dumping)
  if (['Aufgegeben', 'Zeit abgelaufen', 'Verbindung verloren'].includes(m.reason)) {
    const loser = m.winner === m.p1 ? m.p2 : m.p1;
    const r = await one(`SELECT COUNT(*)::int n, COALESCE(SUM(stake),0)::int s FROM matches WHERE winner=$1 AND ((p1=$2 AND p2=$3) OR (p1=$3 AND p2=$2))
      AND reason IN ('Aufgegeben','Zeit abgelaufen','Verbindung verloren') AND started_at >= now() - interval '7 days'`, m.winner, a, b);
    if (r.n >= 3) await raise('Verdacht Geldverschiebung', 'hoch', `${r.n}× kampflos an denselben Gegner verloren (${(r.s / 100).toFixed(2)} € Einsatz)`, { user_id: loser, other_user_id: m.winner, match_id: m.id });
  }
  // 4) Ungewöhnlich hohe Gewinnquote → möglicher Bot oder Betrug
  for (const u of [m.p1, m.p2]) {
    const s = await one(`SELECT COUNT(*)::int n, COUNT(*) FILTER (WHERE winner=$1)::int w FROM matches WHERE (p1=$1 OR p2=$1) AND status='finished' AND result<>'draw'`, u);
    if (s.n >= 20 && s.w / s.n > 0.85) await raise('Sehr hohe Gewinnquote', 'niedrig', `${s.w} von ${s.n} gewonnen (${Math.round(s.w / s.n * 100)} %)`, { user_id: u });
  }
}

async function onWithdrawal(userId, amount) {
  // Einzahlen und fast ohne Spielen wieder auszahlen → typisches Geldwäsche-Muster
  const dep = (await one(`SELECT COALESCE(SUM(amount),0)::int s FROM payments WHERE user_id=$1 AND kind='deposit' AND status='succeeded' AND created_at >= now() - interval '7 days'`, userId)).s;
  const wag = (await one(`SELECT COALESCE(SUM(m.stake),0)::int s FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.user_id=$1 AND m.started_at >= now() - interval '7 days'`, userId)).s;
  if (dep > 0 && wag < dep * 0.5) await raise('Auszahlung fast ohne Spiel', 'mittel', `7 Tage: ${(dep / 100).toFixed(2)} € eingezahlt, nur ${(wag / 100).toFixed(2)} € gespielt, ${(amount / 100).toFixed(2)} € Auszahlung beantragt`, { user_id: userId });
  if (amount >= 100000) await raise('Große Auszahlung', 'mittel', `${(amount / 100).toFixed(2)} € beantragt`, { user_id: userId });
}

module.exports = { raise, afterMatch, onWithdrawal };
