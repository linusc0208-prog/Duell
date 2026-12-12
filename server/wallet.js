// Geld-Logik: doppelte Buchführung, Treuhand pro Duell, Ein-/Auszahlungen.
// Alle Beträge in Cent (Ganzzahlen) – nie mit Kommazahlen rechnen.
// Jede Geldbewegung läuft in einer Datenbank-Transaktion UND nacheinander (serial), damit nichts doppelt
// ausgegeben werden kann, auch wenn zwei Anfragen gleichzeitig kommen.
const crypto = require('crypto');
const { q, one, val, tx, serial, settings } = require('./db');

const U = id => `user:${id}`;
const ESC = mid => `escrow:${mid}`;
const FEES = 'platform:fees';
const HOUSE = 'house:bots';

// Eine Buchung = mehrere Einträge mit Summe 0. t = Transaktion
async function book(t, entries, meta = {}) {
  const sum = entries.reduce((s, e) => s + e.amount, 0);
  if (sum !== 0) throw new Error('Buchung nicht ausgeglichen: ' + sum);
  for (const e of entries) if (!Number.isInteger(e.amount)) throw new Error('Betrag muss ganze Cent sein');
  const id = crypto.randomUUID();
  for (const e of entries) {
    if (!e.amount) continue;
    const m = /^user:(\d+)$/.exec(e.account);
    await t.q(`INSERT INTO ledger(tx,account,user_id,amount,type,match_id,payment_id,note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      id, e.account, m ? +m[1] : null, e.amount, e.type || meta.type, meta.match_id ?? null, meta.payment_id ?? null, e.note ?? meta.note ?? null);
  }
  return id;
}
const sumOf = (t, account) => t.val('SELECT COALESCE(SUM(amount),0)::int s FROM ledger WHERE account=$1', account);
const balanceOf = account => val('SELECT COALESCE(SUM(amount),0)::int s FROM ledger WHERE account=$1', account);
const balance = userId => balanceOf(U(userId));
const money = fn => serial(() => tx(fn));
const tooLow = who => Object.assign(new Error('Guthaben zu niedrig'), { who });

// ---------- Duelle zu zweit ----------
const lockStakes = (matchId, p1, p2, stake) => money(async t => {
  if (await sumOf(t, U(p1)) < stake) throw tooLow(p1);
  if (await sumOf(t, U(p2)) < stake) throw tooLow(p2);
  await book(t, [{ account: U(p1), amount: -stake, type: 'stake' }, { account: U(p2), amount: -stake, type: 'stake' }, { account: ESC(matchId), amount: 2 * stake, type: 'stake' }],
    { match_id: matchId, note: 'Einsätze gesperrt' });
});
// result: 'p1' | 'p2' | 'draw' | 'aborted'
// Sieg: Pot minus Gebühr. Unentschieden: jeder Einsatz minus halbe Gebühr. Abbruch: alles zurück ohne Gebühr.
const settle = (match, result) => money(async t => {
  const pot = await sumOf(t, ESC(match.id));
  if (pot <= 0) return { fee: 0 };
  if (result === 'aborted') {
    const half = Math.floor(pot / 2);
    await book(t, [{ account: ESC(match.id), amount: -pot, type: 'refund' }, { account: U(match.p1), amount: half, type: 'refund' }, { account: U(match.p2), amount: pot - half, type: 'refund' }],
      { match_id: match.id, note: 'Duell abgebrochen – Einsätze zurück' });
    return { fee: 0 };
  }
  const fee = Math.round(pot * settings().fee_pct / 100);
  if (result === 'draw') {
    const each = Math.floor((pot - fee) / 2), rest = pot - fee - 2 * each;
    await book(t, [{ account: ESC(match.id), amount: -pot, type: 'payout' }, { account: U(match.p1), amount: each, type: 'payout' }, { account: U(match.p2), amount: each, type: 'payout' }, { account: FEES, amount: fee + rest, type: 'fee' }],
      { match_id: match.id, note: 'Unentschieden' });
    return { fee: fee + rest };
  }
  const winner = result === 'p1' ? match.p1 : match.p2;
  await book(t, [{ account: ESC(match.id), amount: -pot, type: 'payout' }, { account: U(winner), amount: pot - fee, type: 'payout' }, { account: FEES, amount: fee, type: 'fee' }],
    { match_id: match.id, note: 'Gewinn' });
  return { fee, winner };
});

// ---------- Mehrspieler-Duelle (3–6 Spieler) ----------
// DEMO-Bots spielen mit Geld aus dem Hauskonto 'house:bots' und geben danach alles dorthin zurück.
const lockStakesN = (matchId, players, stake) => money(async t => {
  for (const pl of players) {
    if (pl.bot) await book(t, [{ account: HOUSE, amount: -stake, type: 'bot_fund' }, { account: U(pl.id), amount: stake, type: 'bot_fund' }], { match_id: matchId, note: 'Demo-Bot bekommt Einsatz' });
    else if (await sumOf(t, U(pl.id)) < stake) throw tooLow(pl.id);
  }
  await book(t, [...players.map(pl => ({ account: U(pl.id), amount: -stake, type: 'stake' })), { account: ESC(matchId), amount: stake * players.length, type: 'stake' }],
    { match_id: matchId, note: `Einsätze gesperrt (${players.length} Spieler)` });
});
// winnerId = Sieger, null = keiner (Pot geteilt), 'aborted' = alles zurück ohne Gebühr
const settleN = (matchId, players, winnerId) => money(async t => {
  const pot = await sumOf(t, ESC(matchId)); let fee = 0;
  if (pot > 0) {
    if (winnerId === 'aborted' || winnerId == null) {
      fee = winnerId === 'aborted' ? 0 : Math.round(pot * settings().fee_pct / 100);
      const each = Math.floor((pot - fee) / players.length), rest = pot - fee - each * players.length, ty = winnerId === 'aborted' ? 'refund' : 'payout';
      await book(t, [{ account: ESC(matchId), amount: -pot, type: ty }, ...players.map(pl => ({ account: U(pl.id), amount: each, type: ty })), { account: FEES, amount: fee + rest, type: 'fee' }],
        { match_id: matchId, note: winnerId === 'aborted' ? 'Abbruch – Einsätze zurück' : 'Kein Sieger – Pot geteilt' });
      fee += rest;
    } else {
      fee = Math.round(pot * settings().fee_pct / 100);
      await book(t, [{ account: ESC(matchId), amount: -pot, type: 'payout' }, { account: U(winnerId), amount: pot - fee, type: 'payout' }, { account: FEES, amount: fee, type: 'fee' }], { match_id: matchId, note: 'Gewinn' });
    }
  }
  for (const pl of players) if (pl.bot) { const b = await sumOf(t, U(pl.id)); if (b) await book(t, [{ account: U(pl.id), amount: -b, type: 'bot_sweep' }, { account: HOUSE, amount: b, type: 'bot_sweep' }], { match_id: matchId, note: 'Demo-Bot zurück ins Hauskonto' }); }
  return { fee };
});

// Abrechnung mit festen Auszahlungen pro Spieler (für Spiele, bei denen der Betrag vom Verlauf abhängt,
// z. B. „Trau dich“ oder „Wer nimmt den Pot?“). Was im Treuhandkonto übrig bleibt, ist die Gebühr.
const settlePayouts = (matchId, players, payouts) => money(async t => {
  const pot = await sumOf(t, ESC(matchId));
  const pay = players.map((pl, i) => Math.max(0, Math.round(payouts[i] || 0)));
  const sum = pay.reduce((a, b) => a + b, 0);
  if (sum > pot) throw new Error('Auszahlung größer als Pot');
  const fee = pot - sum;
  if (pot > 0) await book(t, [{ account: ESC(matchId), amount: -pot, type: 'payout' }, ...players.map((pl, i) => ({ account: U(pl.id), amount: pay[i], type: 'payout' })), { account: FEES, amount: fee, type: 'fee' }],
    { match_id: matchId, note: 'Abrechnung nach Spielverlauf' });
  for (const pl of players) if (pl.bot) { const b = await sumOf(t, U(pl.id)); if (b) await book(t, [{ account: U(pl.id), amount: -b, type: 'bot_sweep' }, { account: HOUSE, amount: b, type: 'bot_sweep' }], { match_id: matchId, note: 'Demo-Bot zurück ins Hauskonto' }); }
  return { fee };
});

// ---------- Einzahlungen ----------
const depositedThisMonth = userId => val(`SELECT COALESCE(SUM(amount),0)::int s FROM payments
  WHERE user_id=$1 AND kind='deposit' AND status='succeeded' AND created_at >= date_trunc('month', now())`, userId);

async function checkDeposit(user, amount) {
  const s = settings();
  if (!Number.isInteger(amount) || amount < s.min_deposit || amount > s.max_deposit) return `Einzahlung zwischen ${s.min_deposit / 100} € und ${s.max_deposit / 100} €`;
  if (user.status !== 'active') return 'Konto gesperrt oder Selbstsperre aktiv';
  if (!['self_declared', 'verified'].includes(user.age_status)) return 'Altersbestätigung fehlt';
  if (user.deposit_limit_month != null && await depositedThisMonth(user.id) + amount > user.deposit_limit_month) return `Dein Monatslimit (${user.deposit_limit_month / 100} €) wäre überschritten`;
  return null;
}
const creditDeposit = payment => money(t => book(t, [{ account: `external:${payment.provider}`, amount: -payment.amount, type: 'deposit' }, { account: U(payment.user_id), amount: payment.amount, type: 'deposit' }],
  { payment_id: payment.id, note: 'Einzahlung' }));

// ---------- Auszahlungen (vom Admin freigegeben) ----------
// Beim Antrag wird der Betrag sofort reserviert (hold), damit er nicht weiter verspielt werden kann.
const requestWithdrawal = (user, amount, provider) => money(async t => {
  if (!Number.isInteger(amount) || amount < 100) throw new Error('Mindestens 1 €');
  if (user.age_status !== 'verified') throw new Error('Für Auszahlungen ist eine geprüfte Identität nötig');
  if (await sumOf(t, U(user.id)) < amount) throw new Error('Guthaben zu niedrig');
  const id = await t.val(`INSERT INTO payments(user_id,kind,amount,status,provider) VALUES ($1,'withdrawal',$2,'pending',$3) RETURNING id`, user.id, amount, provider);
  await book(t, [{ account: U(user.id), amount: -amount, type: 'withdrawal_hold' }, { account: `hold:withdrawal:${id}`, amount, type: 'withdrawal_hold' }], { payment_id: id, note: 'Auszahlung beantragt' });
  return id;
});
const decideWithdrawal = (paymentId, approve, note) => money(async t => {
  const p = await t.one('SELECT * FROM payments WHERE id=$1', paymentId);
  if (!p || p.kind !== 'withdrawal' || p.status !== 'pending') throw new Error('Auszahlung nicht offen');
  const hold = `hold:withdrawal:${p.id}`;
  if (approve) await book(t, [{ account: hold, amount: -p.amount, type: 'withdrawal' }, { account: `external:${p.provider}`, amount: p.amount, type: 'withdrawal' }], { payment_id: p.id, note: 'Auszahlung freigegeben' });
  else await book(t, [{ account: hold, amount: -p.amount, type: 'withdrawal_reversal' }, { account: U(p.user_id), amount: p.amount, type: 'withdrawal_reversal' }], { payment_id: p.id, note: 'Auszahlung abgelehnt' });
  await t.q(`UPDATE payments SET status=$1, admin_note=$2, decided_at=now() WHERE id=$3`, approve ? 'approved' : 'rejected', note || null, p.id);
  return p;
});

// ---------- Manuelle Korrektur (nur Admin, immer mit Grund) ----------
const adminAdjust = (userId, amount, reason) => money(async t => {
  if (!reason || reason.trim().length < 3) throw new Error('Grund angeben');
  if (amount < 0 && await sumOf(t, U(userId)) + amount < 0) throw new Error('Guthaben würde negativ');
  await book(t, [{ account: U(userId), amount, type: 'adjustment' }, { account: 'adjust:admin', amount: -amount, type: 'adjustment' }], { note: reason });
});

// Kassenprüfung: Summe aller Einträge = 0, kein Spielerkonto negativ, keine Treuhand außer bei laufenden Duellen.
async function audit() {
  const total = await val('SELECT COALESCE(SUM(amount),0)::int s FROM ledger');
  const negative = await q(`SELECT account, SUM(amount)::int s FROM ledger WHERE account LIKE 'user:%' GROUP BY account HAVING SUM(amount) < 0`);
  const openEscrow = await q(`SELECT l.account, SUM(l.amount)::int s FROM ledger l LEFT JOIN matches m ON m.id = split_part(l.account, ':', 2)::int
    WHERE l.account LIKE 'escrow:%' AND (m.id IS NULL OR m.status <> 'running') GROUP BY l.account HAVING SUM(l.amount) <> 0`);
  return { ok: total === 0 && !negative.length && !openEscrow.length, total, negative, openEscrow };
}

module.exports = { HOUSE, FEES, lockStakes, settle, lockStakesN, settleN, settlePayouts, balance, balanceOf, checkDeposit, creditDeposit, requestWithdrawal, decideWithdrawal, adminAdjust, audit, depositedThisMonth };
