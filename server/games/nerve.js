// Nerven-Crash (2 Spieler, gleichzeitig). Beide sehen dieselbe Rakete. Sie steigt, bis das Triebwerk versagt –
// kurz vorher stottert sie immer (Warnphase). Wer später aussteigt, ohne zu explodieren, holt die Runde.
// Wer zuerst 2 Runden hat, gewinnt. Den Absturzzeitpunkt kennt nur der Server.
const M = t => Math.exp(0.3 * t), LAG = 0.08, MAXR = 7;
const n3 = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
module.exports = {
  id: 'nerve', name: 'Nerven-Crash', realtime: true, minPlayers: 2, maxPlayers: 2, tickHz: 20, sendEvery: 2,
  create(players) {
    const s = { P: players.map(p => ({ ...p, in: true, place: null })), score: [0, 0], round: 0, phase: 'count', pt: 1.6, t: 0, T: 0, W: 0, ex: [null, null], last: null, rev: 0 };
    this.newRound(s); return s;
  },
  newRound(s) {
    s.round++; s.t = 0; s.T = 2.6 + Math.random() * 5; s.W = 0.6 + Math.random() * 0.25; s.ex = [null, null]; s.phase = 'count'; s.pt = 1.6; s.last = null;
    // Bots planen ihren Ausstieg wie im Übungsmodus
    s.plan = s.P.map(p => { if (!p.bot) return null; const sk = p.sk || .6;
      return Math.random() < .12 * (1 - sk) ? (s.T - s.W) * (.4 + Math.random() * .5) : s.T - s.W + .17 + (1 - sk) * .33 + Math.abs(n3()) * .25; });
    s.rev++;
  },
  exit(s, i, at) { if (s.phase !== 'fly' || s.ex[i]) return 'Nicht möglich'; const tt = Math.max(0, Math.min(at, s.t)); s.ex[i] = { t: tt, m: M(tt) }; s.rev++; return null; },
  input(s, i, d) { if (d && d.exit) { const e = this.exit(s, i, s.t - LAG); return e ? { error: e } : {}; } return { error: 'Ungültig' }; },
  forfeit(s, i) { s.P[i].in = false; s.phase = 'over'; s.win = 1 - i; s.endText = { [i]: 'Aufgegeben', [1 - i]: 'Der Gegner hat aufgegeben' }; return { end: 1 - i }; },
  tick(s, dt) {
    if (s.phase === 'over') return {};
    if (s.phase === 'count') { s.pt -= dt; if (s.pt <= 0) { s.phase = 'fly'; s.rev++; } return {}; }
    if (s.phase === 'fly') {
      s.t += dt;
      s.P.forEach((p, i) => { if (p.bot && !s.ex[i] && s.plan[i] < s.T && s.t >= s.plan[i]) this.exit(s, i, s.plan[i]); });
      if (s.t >= s.T) {
        s.t = s.T; s.phase = 'boom'; s.pt = 2.4;
        const a = s.ex[0] ? s.ex[0].m : 0, b = s.ex[1] ? s.ex[1].m : 0, w = a > b ? 0 : b > a ? 1 : -1;
        if (w >= 0) s.score[w]++;
        s.last = { w, a, b, crash: M(s.T) }; s.rev++;
        if (s.score[0] >= 2 || s.score[1] >= 2 || s.round >= MAXR) {
          s.phase = 'over'; const win = s.score[0] > s.score[1] ? 0 : s.score[1] > s.score[0] ? 1 : null;
          s.endText = win == null ? null : { [win]: `${s.score[win]}:${s.score[1 - win]} Runden – du hast die besseren Nerven`, [1 - win]: `${s.score[1 - win]}:${s.score[win]} Runden – ${s.P[win].name} hat länger durchgehalten` };
          return { end: win, reason: win == null ? 'Unentschieden nach 7 Runden' : 'Mehr Runden gewonnen', event: 'boom' };
        }
        return { event: 'boom' };
      }
      return {};
    }
    if (s.phase === 'boom') { s.pt -= dt; if (s.pt <= 0) this.newRound(s); }
    return {};
  },
  view(s, i) {
    const o = 1 - i;
    return { kind: 'nerve', you: i, names: s.P.map(p => p.name), round: s.round, phase: s.phase, cnt: s.phase === 'count' ? Math.ceil(s.pt / 0.55) : 0,
      t: s.t, warn: s.phase === 'fly' && s.t >= s.T - s.W, score: [s.score[i], s.score[o]],
      me: s.ex[i] && { t: s.ex[i].t, m: s.ex[i].m }, op: s.ex[o] && { t: s.ex[o].t, m: s.ex[o].m },
      last: s.last && { w: s.last.w < 0 ? 0 : s.last.w === i ? 1 : 2, me: i === 0 ? s.last.a : s.last.b, op: i === 0 ? s.last.b : s.last.a, crash: s.last.crash } };
  },
};
