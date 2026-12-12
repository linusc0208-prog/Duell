// Wer nimmt den Pot? (2 Spieler, gleichzeitig). Beide zahlen laufend ein, der Pot wächst bis zum Einsatz.
// Wer den Pot nimmt, beendet das Duell und bekommt seinen Anteil (steigt von 30 % auf 95 %), der andere den Rest.
// Nehmen klappt nur, wenn die Nadel im grünen Feld steht – daneben 2,5 s gesperrt. Nimmt keiner, wird geteilt.
// Nadel und Feld hängen nur von der Zeit ab, deshalb kann die App sie flüssig selbst zeichnen.
const T = 25, ZW = 14, LOCK = 2.5, LAG = 0.15;
const C = t => 0.2 + 0.8 * Math.pow(t / T, 1.6);                 // Einzahlung je Spieler als Anteil vom Einsatz
const SH = t => Math.min(0.95, 0.3 + 0.65 * Math.pow(t / T, 1.25)); // Anteil für den, der nimmt
const needle = t => { const u = (t * 110) % 200; return u <= 100 ? u : 200 - u; };
const zone = t => 50 + 30 * Math.sin(t * 1.1);
const inZ = t => Math.abs(needle(t) - zone(t)) <= ZW / 2;
module.exports = {
  id: 'foo', name: 'Wer nimmt den Pot?', realtime: true, minPlayers: 2, maxPlayers: 2, tickHz: 20, sendEvery: 4, variable: true,
  create(players) {
    return { P: players.map(p => ({ ...p, in: true, place: null })), phase: 'count', pt: 1.8, t: 0, lock: [0, 0], miss: [0, 0], taken: null, rev: 0,
      goal: players.map(p => Math.min(.9, Math.max(.52, .58 + .18 * (p.sk || .6) + (Math.random() - .5) * .22))), next: [0, 0] };
  },
  take(s, i, hit) {
    if (s.phase !== 'run' || s.lock[i] > 0) return 'Gesperrt';
    if (!hit) { s.lock[i] = LOCK; s.miss[i]++; s.rev++; return null; }
    s.taken = { by: i, t: s.t, share: SH(s.t), c: C(s.t) }; s.phase = 'over'; s.rev++; return null;
  },
  input(s, i, d) {
    if (!d || !d.take) return { error: 'Ungültig' };
    // Ausgleich für die Übertragungszeit: zählt, wenn die Nadel in den letzten 0,15 s im Feld war
    let hit = false; for (let a = Math.max(0, s.t - LAG); a <= s.t + 1e-9; a += 0.01) if (inZ(a)) { hit = true; break; }
    const e = this.take(s, i, hit); if (e) return { error: e }; return this.result(s);
  },
  forfeit(s, i) { if (s.phase === 'over') return {}; s.taken = { by: 1 - i, t: s.t, share: SH(s.t), c: C(s.t), forfeit: true }; s.phase = 'over'; return this.result(s); },
  // Ergebnis in Cent – wird nach dem Ende von payouts() genutzt
  money(s, stake, feePct) {
    const k = s.taken ? s.taken.c : C(T), c = Math.round(stake * k), pot = 2 * c, fee = Math.round(pot * feePct / 100), eff = pot - fee;
    if (!s.taken) { const a = Math.floor(eff / 2); return { pay: [stake - c + a, stake - c + eff - a], c, pot }; }
    const i = s.taken.by, mine = Math.round(eff * s.taken.share), pay = [0, 0];
    pay[i] = stake - c + mine; pay[1 - i] = stake - c + eff - mine; return { pay, c, pot };
  },
  payouts(s, stake, feePct) { return this.money(s, stake, feePct).pay; },
  result(s) {
    if (s.phase !== 'over') return {};
    if (!s.taken) { s.endText = { 0: 'Keiner hat genommen – der Pot wird geteilt', 1: 'Keiner hat genommen – der Pot wird geteilt' }; return { end: null, reason: 'Pot geteilt' }; }
    const i = s.taken.by, p = Math.round(s.taken.share * 100);
    s.endText = s.taken.forfeit ? { [i]: 'Der Gegner hat aufgegeben – du bekommst deinen Anteil', [1 - i]: 'Aufgegeben' }
      : { [i]: `Du hast den Pot bei ${p} % genommen`, [1 - i]: `${s.P[i].name} hat den Pot bei ${p} % genommen – du bekommst die restlichen ${100 - p} %` };
    // „Sieger“ ist, wer mehr Geld bekommt (wer zu früh nimmt, verliert trotzdem)
    return { end: s.taken.share > 0.5 ? i : s.taken.share < 0.5 ? 1 - i : null, reason: 'Pot genommen' };
  },
  tick(s, dt) {
    if (s.phase === 'over') return {};
    if (s.phase === 'count') { s.pt -= dt; if (s.pt <= 0) { s.phase = 'run'; s.rev++; } return {}; }
    s.t = Math.min(T, s.t + dt); s.lock = s.lock.map(x => Math.max(0, x - dt));
    for (const [i, p] of s.P.entries()) if (p.bot && SH(s.t) >= s.goal[i] && s.lock[i] <= 0 && inZ(s.t) && s.t >= s.next[i]) {
      s.next[i] = s.t + .3; this.take(s, i, Math.random() < .45 + .45 * (p.sk || .6)); if (s.phase === 'over') return this.result(s);
    }
    if (s.t >= T) { s.phase = 'over'; return this.result(s); }
    return {};
  },
  view(s, i) {
    return { kind: 'foo', you: i, names: s.P.map(p => p.name), phase: s.phase, cnt: s.phase === 'count' ? Math.ceil(s.pt / 0.6) : 0, t: s.t, T, zw: ZW,
      c: C(s.t), share: SH(s.t), lock: s.lock[i], opLock: s.lock[1 - i], miss: [s.miss[i], s.miss[1 - i]],
      taken: s.taken && { me: s.taken.by === i, share: s.taken.share } };
  },
};
