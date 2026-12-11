// Geld-Logik: doppelte Buchführung, Treuhand pro Duell, Ein-/Auszahlungen.
// Alle Beträge in Cent (Ganzzahlen) – nie mit Kommazahlen rechnen.
const crypto = require('crypto');
const { db, settings } = require('./db');

const U = id => `user:${id}`;
const ESC = mid => `escrow:${mid}`;
const FEES = 'platform:fees';

const insert = db.prepare(`INSERT INTO ledger(tx,account,user_id,amount,type,match_id,payment_id,note)
  VALUES (@tx,@account,@user_id,@amount,@type,@match_id,@payment_id,@note)`);

// Eine Buchung = mehrere Einträge mit Summe 0. Läuft immer in einer DB-Transaktion.
function book(entries, meta = {}) {
  const sum = entries.reduce((s, e) => s + e.amount, 0);
  if (sum !== 0) throw new Error('Buchung nicht ausgeglichen: ' + sum);
  for (const e of entries) if (!Number.isInteger(e.amount)) throw new Error('Betrag muss ganze Cent sein');
  const tx = crypto.randomUUID();
  for (const e of entries) {
    const m = /^user:(\d+)$/.exec(e.account);
    insert.run({ tx, account: e.account, user_id: m ? +m[1] : null, amount: e.amount, type: e.type || meta.type,
      match_id: meta.match_id ?? null, payment_id: meta.payment_id ?? null, note: e.note ?? meta.note ?? null });
  }
  return tx;
}
const balanceOf = account => db.prepare('SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE account=?').get(account).s;
const balance = userId => balanceOf(U(userId));

// ---------- Duelle ----------
// Beim Matchstart: beide Einsätze ins Treuhandkonto des Duells. Scheitert einer, wird nichts gebucht.
const lockStakes = db.transaction((matchId, p1, p2, stake) => {
  if (balance(p1) < stake) throw Object.assign(new Error('Guthaben zu niedrig'), { who: p1 });
  if (balance(p2) < stake) throw Object.assign(new Error('Guthaben zu niedrig'), { who: p2 });
  book([
    { account: U(p1), amount: -stake, type: 'stake' },
    { account: U(p2), amount: -stake, type: 'stake' },
    { account: ESC(matchId), amount: 2 * stake, type: 'stake' },
  ], { match_id: matchId, note: 'Einsätze gesperrt' });
});

// Abrechnung. result: 'p1' | 'p2' | 'draw' | 'aborted'
// Sieg: Gewinner bekommt Pot minus Gebühr. Unentschieden: jeder bekommt Einsatz minus halbe Gebühr.
// Abbruch (Serverfehler, beide weg): volle Rückzahlung ohne Gebühr.
const settle = db.transaction((match, result) => {
  const pot = balanceOf(ESC(match.id));
  if (pot <= 0) return { fee: 0 };
  const feePct = settings().fee_pct;
  if (result === 'aborted') {
    const half = Math.floor(pot / 2);
    book([
      { account: ESC(match.id), amount: -pot, type: 'refund' },
      { account: U(match.p1), amount: half, type: 'refund' },
      { account: U(match.p2), amount: pot - half, type: 'refund' },
    ], { match_id: match.id, note: 'Duell abgebrochen – Einsätze zurück' });
    return { fee: 0 };
  }
  const fee = Math.round(pot * feePct / 100);
  if (result === 'draw') {
    const each = Math.floor((pot - fee) / 2), rest = pot - fee - 2 * each;
    book([
      { account: ESC(match.id), amount: -pot, type: 'payout' },
      { account: U(match.p1), amount: each, type: 'payout' },
      { account: U(match.p2), amount: each, type: 'payout' },
      { account: FEES, amount: fee + rest, type: 'fee' },
    ], { match_id: match.id, note: 'Unentschieden' });
    return { fee: fee + rest };
  }
  const winner = result === 'p1' ? match.p1 : match.p2;
  book([
    { account: ESC(match.id), amount: -pot, type: 'payout' },
    { account: U(winner), amount: pot - fee, type: 'payout' },
    { account: FEES, amount: fee, type: 'fee' },
  ], { match_id: match.id, note: 'Gewinn' });
  return { fee, winner };
});

// ---------- Mehrspieler-Duelle (3–6 Spieler) ----------
// DEMO-Bots spielen mit Geld aus dem Hauskonto 'house:bots'. Vor dem Duell bekommt jeder Bot seinen Einsatz,
// danach wird sein Konto wieder ins Hauskonto zurückgebucht. So bleibt die Buchführung vollständig – und man
// sieht in der Admin-Ansicht genau, was die Bots gewonnen oder verloren haben.
const HOUSE = 'house:bots';
const lockStakesN = db.transaction((matchId, players, stake) => {
  for (const pl of players) {
    if (pl.bot) book([{ account: HOUSE, amount: -stake, type: 'bot_fund' }, { account: U(pl.id), amount: stake, type: 'bot_fund' }], { match_id: matchId, note: 'Demo-Bot bekommt Einsatz' });
    else if (balance(pl.id) < stake) throw Object.assign(new Error('Guthaben zu niedrig'), { who: pl.id });
  }
  book([...players.map(pl => ({ account: U(pl.id), amount: -stake, type: 'stake' })), { account: ESC(matchId), amount: stake * players.length, type: 'stake' }],
    { match_id: matchId, note: `Einsätze gesperrt (${players.length} Spieler)` });
});
// winnerId = Sieger, null = keiner (Pot geteilt), 'aborted' = alles zurück ohne Gebühr
const settleN = db.transaction((matchId, players, winnerId) => {
  const pot = balanceOf(ESC(matchId)); let fee = 0;
  if (pot > 0) {
    if (winnerId === 'aborted' || winnerId == null) {
      fee = winnerId === 'aborted' ? 0 : Math.round(pot * settings().fee_pct / 100);
      const each = Math.floor((pot - fee) / players.length), rest = pot - fee - each * players.length;
      book([{ account: ESC(matchId), amount: -pot, type: winnerId === 'aborted' ? 'refund' : 'payout' }, ...players.map(pl => ({ account: U(pl.id), amount: each, type: winnerId === 'aborted' ? 'refund' : 'payout' })), ...(fee + rest ? [{ account: FEES, amount: fee + rest, type: 'fee' }] : [])],
        { match_id: matchId, note: winnerId === 'aborted' ? 'Abbruch – Einsätze zurück' : 'Kein Sieger – Pot geteilt' });
      fee += rest;
    } else {
      fee = Math.round(pot * settings().fee_pct / 100);
      book([{ account: ESC(matchId), amount: -pot, type: 'payout' }, { account: U(winnerId), amount: pot - fee, type: 'payout' }, { account: FEES, amount: fee, type: 'fee' }], { match_id: matchId, note: 'Gewinn' });
    }
  }
  for (const pl of players) if (pl.bot) { const b = balance(pl.id); if (b) book([{ account: U(pl.id), amount: -b, type: 'bot_sweep' }, { account: HOUSE, amount: b, type: 'bot_sweep' }], { match_id: matchId, note: 'Demo-Bot zurück ins Hauskonto' }); }
  return { fee };
});

// ---------- Einzahlungen (über Zahlungsanbieter) ----------
const depositedThisMonth = userId => db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments
  WHERE user_id=? AND kind='deposit' AND status='succeeded' AND created_at >= date('now','start of month')`).get(userId).s;

function checkDeposit(user, amount) {
  const s = settings();
  if (!Number.isInteger(amount) || amount < s.min_deposit || amount > s.max_deposit)
    return `Einzahlung zwischen ${s.min_deposit / 100} € und ${s.max_deposit / 100} €`;
  if (user.status !== 'active') return 'Konto gesperrt oder Selbstsperre aktiv';
  if (!['self_declared', 'verified'].includes(user.age_status)) return 'Altersbestätigung fehlt';
  if (user.deposit_limit_month != null && depositedThisMonth(user.id) + amount > user.deposit_limit_month)
    return `Dein Monatslimit (${user.deposit_limit_month / 100} €) wäre überschritten`;
  return null;
}
const creditDeposit = db.transaction(payment => {
  book([
    { account: `external:${payment.provider}`, amount: -payment.amount, type: 'deposit' },
    { account: U(payment.user_id), amount: payment.amount, type: 'deposit' },
  ], { payment_id: payment.id, note: 'Einzahlung' });
});

// ---------- Auszahlungen (vom Admin freigegeben) ----------
// Beim Antrag wird der Betrag sofort reserviert (hold), damit er nicht weiter verspielt werden kann.
const requestWithdrawal = db.transaction((user, amount, provider) => {
  if (!Number.isInteger(amount) || amount < 100) throw new Error('Mindestens 1 €');
  if (balance(user.id) < amount) throw new Error('Guthaben zu niedrig');
  if (user.age_status !== 'verified') throw new Error('Für Auszahlungen ist eine geprüfte Identität nötig');
  const p = db.prepare(`INSERT INTO payments(user_id,kind,amount,status,provider) VALUES (?,?,?,?,?)`)
    .run(user.id, 'withdrawal', amount, 'pending', provider);
  book([
    { account: U(user.id), amount: -amount, type: 'withdrawal_hold' },
    { account: `hold:withdrawal:${p.lastInsertRowid}`, amount, type: 'withdrawal_hold' },
  ], { payment_id: p.lastInsertRowid, note: 'Auszahlung beantragt' });
  return p.lastInsertRowid;
});
const decideWithdrawal = db.transaction((paymentId, approve, note) => {
  const p = db.prepare('SELECT * FROM payments WHERE id=?').get(paymentId);
  if (!p || p.kind !== 'withdrawal' || p.status !== 'pending') throw new Error('Auszahlung nicht offen');
  const hold = `hold:withdrawal:${p.id}`;
  if (approve) book([{ account: hold, amount: -p.amount, type: 'withdrawal' }, { account: `external:${p.provider}`, amount: p.amount, type: 'withdrawal' }], { payment_id: p.id, note: 'Auszahlung freigegeben' });
  else book([{ account: hold, amount: -p.amount, type: 'withdrawal_reversal' }, { account: U(p.user_id), amount: p.amount, type: 'withdrawal_reversal' }], { payment_id: p.id, note: 'Auszahlung abgelehnt' });
  db.prepare(`UPDATE payments SET status=?, admin_note=?, decided_at=datetime('now') WHERE id=?`).run(approve ? 'approved' : 'rejected', note || null, p.id);
  return p;
});

// ---------- Manuelle Korrektur (nur Admin, immer mit Grund) ----------
const adminAdjust = db.transaction((userId, amount, reason) => {
  if (!reason || reason.trim().length < 3) throw new Error('Grund angeben');
  if (amount < 0 && balance(userId) + amount < 0) throw new Error('Guthaben würde negativ');
  book([{ account: U(userId), amount, type: 'adjustment' }, { account: 'adjust:admin', amount: -amount, type: 'adjustment' }], { note: reason });
});

// Kassenprüfung: Summe aller Einträge muss 0 sein, kein Spielerkonto negativ, keine offene Treuhand außer laufenden Duellen.
function audit() {
  const total = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM ledger').get().s;
  const negative = db.prepare(`SELECT account, SUM(amount) s FROM ledger WHERE account LIKE 'user:%' GROUP BY account HAVING s < 0`).all();
  const openEscrow = db.prepare(`SELECT l.account, SUM(l.amount) s FROM ledger l WHERE l.account LIKE 'escrow:%' GROUP BY l.account HAVING s <> 0`).all()
    .filter(r => { const m = db.prepare('SELECT status FROM matches WHERE id=?').get(+r.account.split(':')[1]); return !m || m.status !== 'running'; });
  return { ok: total === 0 && !negative.length && !openEscrow.length, total, negative, openEscrow };
}

module.exports = { HOUSE, lockStakesN, settleN, book, balance, balanceOf, lockStakes, settle, checkDeposit, creditDeposit, requestWithdrawal, decideWithdrawal, adminAdjust, audit, depositedThisMonth, FEES };
