// Trau dich (2 Spieler, gleichzeitig). Jeder balanciert eine Kugel auf einer Wippe. Solange sie oben bleibt,
// steigt sein Betrag – in der Mitte am schnellsten. Wer aussteigt, friert seinen Betrag ein; der andere muss mehr
// erspielen und selbst aussteigen. Wer runterfällt, solange der andere noch drin ist oder vorne liegt, verliert.
// Der Sieger bekommt den Betrag des Verlierers. Höchstens so viel wie der gewählte Einsatz. Die Physik rechnet der Server.
const TL = 40, K = 0.0165;
const M = t => Math.exp(0.17 * t), rate = t => K * Math.exp(0.18 * t);
const n3 = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
module.exports = {
  id: 'dare', name: 'Trau dich', realtime: true, minPlayers: 2, maxPlayers: 2, tickHz: 30, sendEvery: 2, variable: true,
  create(players) {
    const ph = [Math.random() * 6, Math.random() * 6, Math.random() * 6]; // gleiche Störung für beide – fair
    return { P: players.map(p => {
      const sk = p.sk || .6;
      return { ...p, in: true, place: null, st: 'in', v: 0.1, b: .02 * (Math.random() - .5), vel: 0, th: 0, T: 0, q: 1, at: null,
        bq: Math.min(.95, Math.max(.35, .55 + .35 * sk + n3() * .12)), crash: Math.log(Math.max(.8, 1.8 + 3.4 * sk + n3() * 1.4)) / .25 + 3.5, plan: 6 + Math.random() * 8 + sk * 4 };
    }), ph, phase: 'count', pt: 1.8, t: 0, res: null, rev: 0 };
  },
  input(s, i, d) {
    const p = s.P[i]; if (!d) return { error: 'Ungültig' };
    if (d.tilt != null) { const x = +d.tilt; if (Number.isFinite(x)) p.T = Math.max(-1, Math.min(1, x)); return {}; }
    if (d.exit) { if (s.phase !== 'run' || p.st !== 'in') return { error: 'Nicht möglich' }; p.st = 'out'; p.at = s.t; s.rev++; return this.decide(s); }
    return { error: 'Ungültig' };
  },
  forfeit(s, i) { const p = s.P[i]; if (p.st === 'in' || p.st === 'out') { p.st = 'fell'; if (s.phase === 'count') s.phase = 'run'; } s.gaveUp = i; return this.decide(s); },
  // Prüft nach jeder Änderung, ob das Duell entschieden ist
  decide(s) {
    if (s.res) return {};
    const [a, b] = s.P, fin = (w, why) => { s.res = { w, why }; s.phase = 'over'; this.texts(s); return { end: w, reason: why }; };
    for (const [i, o] of [[0, 1], [1, 0]]) {
      const me = s.P[i], ot = s.P[o];
      if (me.st === 'fell' && ot.st !== 'fell') return fin(o, s.gaveUp === i ? 'gaveup' : ot.st === 'in' ? 'fellWhileIn' : 'fellBehind');
      if (me.st === 'out' && ot.st === 'out') return fin(a.v > b.v ? 0 : b.v > a.v ? 1 : null, 'compare');
    }
    if (a.st === 'fell' && b.st === 'fell') return fin(null, 'bothFell');
    return {};
  },
  texts(s) {
    const { w, why } = s.res, e = v => (v).toFixed(2).replace('.', ',') + ' €';
    if (w == null) { s.endText = { 0: 'Gleichstand', 1: 'Gleichstand' }; return; }
    const l = 1 - w, W = s.P[w], L = s.P[l];
    const lose = { gaveup: 'Aufgegeben', fellWhileIn: `Deine Kugel ist gefallen, während ${W.name} noch drin war`, fellBehind: `Gefallen, bevor du mehr als ${W.name} hattest`, compare: `${W.name} hat mehr erspielt` }[why];
    const win = { gaveup: 'Der Gegner hat aufgegeben', fellWhileIn: `${L.name} ist runtergefallen – sein Betrag gehört dir`, fellBehind: `${L.name} ist gefallen, bevor er dich überholt hat`, compare: 'Mehr erspielt als der Gegner' }[why];
    s.endText = { [w]: win, [l]: lose };
  },
  // Sieger bekommt den Betrag des Verlierers (minus Gebühr), der Rest des Einsatzes geht zurück
  payouts(s, stake, feePct) {
    const v = s.P.map(p => Math.round(stake * p.v));
    if (!s.res || s.res.w == null) return [stake, stake];
    const w = s.res.w, l = 1 - w, fee = Math.round((v[0] + v[1]) * feePct / 100), pay = [0, 0];
    pay[w] = stake + v[l] - fee; pay[l] = stake - v[l]; return pay;
  },
  phys(s, p, dt) {
    const t = s.t, ph = s.ph;
    if (p.bot) {
      const cq = Math.max(.1, Math.min(1, p.bq + .15 * Math.sin(t * 2.1 + ph[1])));
      p.v = Math.min(1, p.v + rate(t) * cq * dt); p.q = cq; p.b = (1 - cq) * Math.sin(t * 3 + ph[2]);
      return;
    }
    const d = (Math.sin(1.3 * t + ph[0]) + .6 * Math.sin(2.9 * t + ph[1]) + .35 * Math.sin(5.3 * t + ph[2])) * (.24 + .5 * (M(t) - 1) * .55) * .92;
    const tg = Math.max(-1.3, Math.min(1.3, d + p.T * 1.7));
    p.th += (tg - p.th) * Math.min(1, dt * 14); p.vel += (p.th * 3.4 + p.b * 2.5) * dt; p.vel *= 1 - 2.4 * dt; p.b += p.vel * dt;
    p.q = Math.max(.08, 1 - Math.pow(Math.min(1, Math.abs(p.b)), 1.3));
    p.v = Math.min(1, p.v + rate(t) * p.q * dt);
  },
  tick(s, dt) {
    if (s.phase === 'over') return {};
    if (s.phase === 'count') { s.pt -= dt; if (s.pt <= 0) { s.phase = 'run'; s.rev++; } return {}; }
    s.t += dt;
    for (const [i, p] of s.P.entries()) {
      if (p.st !== 'in') continue;
      this.phys(s, p, dt);
      const o = s.P[1 - i];
      if (p.bot) {
        if (s.t >= p.crash) { p.st = 'fell'; s.rev++; }
        else if (o.st === 'out') { if (p.v > o.v + .005 || p.v >= 1) { p.st = 'out'; p.at = s.t; s.rev++; } }
        else if (s.t >= p.plan || p.v >= 1) { p.st = 'out'; p.at = s.t; s.rev++; }
      } else {
        if (Math.abs(p.b) > 1) { p.st = 'fell'; s.rev++; }
        else if (p.v >= 1) { p.st = 'out'; p.at = s.t; s.rev++; } // Höchstbetrag erreicht
      }
      const r = this.decide(s); if (r.end !== undefined) return r;
    }
    if (s.t >= TL) { for (const p of s.P) if (p.st === 'in') p.st = 'out'; return this.decide(s); }
    return {};
  },
  view(s, i) {
    const me = s.P[i], op = s.P[1 - i];
    return { kind: 'dare', you: i, names: s.P.map(p => p.name), phase: s.phase, cnt: s.phase === 'count' ? Math.ceil(s.pt / 0.6) : 0, t: s.t, TL,
      me: { st: me.st, v: me.v, b: me.b, th: me.th, q: me.q }, op: { st: op.st, v: op.v } };
  },
};
