// Zahlungsanbieter-Schnittstelle.
// Im Prototyp gibt es nur den Testanbieter: Einzahlungen gehen sofort durch, es fließt kein echtes Geld.
// Für einen echten Anbieter: neue Klasse mit denselben Methoden schreiben und in PROVIDERS eintragen.
// Echte Anbieter bestätigen Zahlungen meist per Webhook – dann erst creditDeposit() aufrufen, nie vorher.
const crypto = require('crypto');
const { db } = require('./db');
const wallet = require('./wallet');

class TestProvider {
  constructor() { this.name = 'test'; }
  // Startet eine Einzahlung. Echte Anbieter liefern hier eine Checkout-URL zurück.
  async createDeposit(payment) {
    // Testkarte: Beträge, die auf 13 Cent enden, schlagen absichtlich fehl (zum Testen der Fehlerwege).
    if (payment.amount % 100 === 13) return { ok: false, ref: 'test_' + crypto.randomUUID(), error: 'Testzahlung abgelehnt' };
    return { ok: true, ref: 'test_' + crypto.randomUUID() };
  }
  // Auszahlung ausführen, nachdem der Admin sie freigegeben hat.
  async payout(payment) { return { ok: true, ref: 'test_po_' + crypto.randomUUID() }; }
}

const PROVIDERS = { test: new TestProvider() };
const provider = () => PROVIDERS[process.env.PAYMENT_PROVIDER || 'test'];

async function deposit(user, amount) {
  const err = wallet.checkDeposit(user, amount);
  if (err) throw new Error(err);
  const pr = provider();
  const id = db.prepare(`INSERT INTO payments(user_id,kind,amount,status,provider) VALUES (?,?,?,?,?)`)
    .run(user.id, 'deposit', amount, 'pending', pr.name).lastInsertRowid;
  const res = await pr.createDeposit({ id, amount, user_id: user.id });
  if (!res.ok) {
    db.prepare(`UPDATE payments SET status='failed', provider_ref=?, admin_note=?, decided_at=datetime('now') WHERE id=?`).run(res.ref, res.error, id);
    throw new Error(res.error || 'Zahlung fehlgeschlagen');
  }
  // Testanbieter bestätigt sofort. Bei echten Anbietern passiert das Folgende im Webhook.
  db.prepare(`UPDATE payments SET status='succeeded', provider_ref=?, decided_at=datetime('now') WHERE id=?`).run(res.ref, id);
  wallet.creditDeposit(db.prepare('SELECT * FROM payments WHERE id=?').get(id));
  return id;
}

async function executePayout(paymentId) {
  const p = db.prepare('SELECT * FROM payments WHERE id=?').get(paymentId);
  const res = await (PROVIDERS[p.provider] || provider()).payout(p);
  if (res.ok) db.prepare('UPDATE payments SET provider_ref=? WHERE id=?').run(res.ref, p.id);
  return res;
}

module.exports = { deposit, executePayout, provider };
