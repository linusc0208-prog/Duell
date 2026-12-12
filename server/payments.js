// Zahlungsanbieter-Schnittstelle.
// Im Prototyp gibt es nur den Testanbieter: Einzahlungen gehen sofort durch, es fließt kein echtes Geld.
// Für einen echten Anbieter: neue Klasse mit denselben Methoden schreiben und in PROVIDERS eintragen.
// Echte Anbieter bestätigen Zahlungen meist per Webhook – dann erst creditDeposit() aufrufen, nie vorher.
const crypto = require('crypto');
const { q, one, val } = require('./db');
const wallet = require('./wallet');

class TestProvider {
  constructor() { this.name = 'test'; }
  // Testkarte: Beträge, die auf 13 Cent enden, schlagen absichtlich fehl (zum Testen der Fehlerwege).
  async createDeposit(payment) {
    if (payment.amount % 100 === 13) return { ok: false, ref: 'test_' + crypto.randomUUID(), error: 'Testzahlung abgelehnt' };
    return { ok: true, ref: 'test_' + crypto.randomUUID() };
  }
  async payout(payment) { return { ok: true, ref: 'test_po_' + crypto.randomUUID() }; }
}

const PROVIDERS = { test: new TestProvider() };
const provider = () => PROVIDERS[process.env.PAYMENT_PROVIDER || 'test'];

async function deposit(user, amount) {
  const err = await wallet.checkDeposit(user, amount);
  if (err) throw new Error(err);
  const pr = provider();
  const id = await val(`INSERT INTO payments(user_id,kind,amount,status,provider) VALUES ($1,'deposit',$2,'pending',$3) RETURNING id`, user.id, amount, pr.name);
  const res = await pr.createDeposit({ id, amount, user_id: user.id });
  if (!res.ok) {
    await q(`UPDATE payments SET status='failed', provider_ref=$1, admin_note=$2, decided_at=now() WHERE id=$3`, res.ref, res.error, id);
    throw new Error(res.error || 'Zahlung fehlgeschlagen');
  }
  // Testanbieter bestätigt sofort. Bei echten Anbietern passiert das Folgende im Webhook.
  await q(`UPDATE payments SET status='succeeded', provider_ref=$1, decided_at=now() WHERE id=$2`, res.ref, id);
  await wallet.creditDeposit(await one('SELECT * FROM payments WHERE id=$1', id));
  return id;
}

async function executePayout(paymentId) {
  const p = await one('SELECT * FROM payments WHERE id=$1', paymentId);
  const res = await (PROVIDERS[p.provider] || provider()).payout(p);
  if (res.ok) await q('UPDATE payments SET provider_ref=$1 WHERE id=$2', res.ref, p.id);
  return res;
}

module.exports = { deposit, executePayout, provider };
