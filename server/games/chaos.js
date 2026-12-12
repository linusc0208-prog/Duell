// Chaos-Duell (2 Spieler): 10 Mini-Spiele hintereinander, für beide exakt dieselben (gleicher Zufallswert).
// Der Server gibt den Takt vor und zählt; die Handys spielen das Mini-Spiel und melden „geschafft“ oder „verpatzt“.
// Antworten nach Ablauf der Zeit zählen als verpatzt. Bei Gleichstand nach 10 Spielen: Sudden Death.
const N = 10;
// Dauer (ms) und Bot-Trefferquote je Mini-Spiel – gleiche Reihenfolge wie MICRO in public/chaos.js
const MG = [[2600, .86], [3900, .78], [3200, .8], [3000, .8], [3400, .82], [3300, .76], [5600, .7], [2600, .8], [3000, .74], [2700, .8], [3000, .78], [3700, .75]];
const CUE = .85, GRACE = .5, SHOW = 1.3;
module.exports = {
  id: 'chaos', name: 'Chaos-Duell', realtime: true, minPlayers: 2, maxPlayers: 2, tickHz: 10, sendEvery: 1,
  create(players) {
    const order = []; while (order.length < 40) { const sh = [...MG.keys()].sort(() => Math.random() - .5); if (order.length && sh[0] === order[order.length - 1]) sh.push(sh.shift()); order.push(...sh); }
    return { P: players.map(p => ({ ...p, in: true, place: null })), order, seed: (Math.random() * 1e9) | 0, i: -1, phase: 'intro', pt: 2.2, sd: false, ok: [[], []], cur: [null, null], rev: 0 };
  },
  sp(i) { return 1 + Math.floor(Math.min(i, 9) / 3) * .2; },
  next(s) {
    s.i++; s.cur = [null, null]; s.phase = 'cue'; s.pt = CUE;
    const [ms, cpu] = MG[s.order[s.i]], sp = this.sp(s.i); s.dur = ms / Math.sqrt(sp) / 1000;
    s.botRes = s.P.map(p => p.bot ? { pass: Math.random() < Math.min(.97, cpu * (.6 + .45 * (p.sk || .6)) / Math.pow(sp, .35)), at: .6 + Math.random() * s.dur * .7 } : null);
    s.rev++;
  },
  input(s, i, d) {
    if (!d || d.i !== s.i || s.phase !== 'play' || s.cur[i] != null) return { error: 'Zu spät' };
    s.cur[i] = !!d.pass; s.rev++; return {};
  },
  forfeit(s, i) { s.phase = 'over'; s.endText = { [i]: 'Aufgegeben', [1 - i]: 'Der Gegner hat aufgegeben' }; return { end: 1 - i, reason: 'Aufgegeben' }; },
  resolve(s) {
    for (const k of [0, 1]) s.ok[k].push(s.cur[k] === true);
    s.phase = 'show'; s.pt = SHOW; s.rev++;
    const p = s.ok[0].filter(Boolean).length, c = s.ok[1].filter(Boolean).length, n = s.i + 1;
    let end;
    if (s.sd) { if (p !== c) end = p > c ? 0 : 1; else if (n >= 30) end = null; }
    else if (N - n < Math.abs(p - c)) end = p > c ? 0 : 1;      // nicht mehr aufzuholen
    else if (n === N) { if (p !== c) end = p > c ? 0 : 1; else s.sd = true; }
    if (end !== undefined) {
      s.phase = 'over';
      if (end != null) s.endText = { [end]: `${Math.max(p, c)}:${Math.min(p, c)} geschafft – du warst schneller`, [1 - end]: `${Math.min(p, c)}:${Math.max(p, c)} geschafft – ${s.P[end].name} war besser` };
      return { end, reason: end == null ? 'Gleichstand' : 'Mehr Mini-Spiele geschafft', event: 'show' };
    }
    return { event: 'show' };
  },
  tick(s, dt) {
    if (s.phase === 'over') return {};
    s.pt -= dt;
    if (s.phase === 'intro') { if (s.pt <= 0) this.next(s); return {}; }
    if (s.phase === 'cue') { if (s.pt <= 0) { s.phase = 'play'; s.pt = s.dur + GRACE; s.t = 0; s.rev++; } return {}; }
    if (s.phase === 'play') {
      s.t += dt;
      s.P.forEach((p, k) => { if (p.bot && s.cur[k] == null && s.t >= s.botRes[k].at) s.cur[k] = s.botRes[k].pass; });
      if ((s.cur[0] != null && s.cur[1] != null) || s.pt <= 0) return this.resolve(s);
      return {};
    }
    if (s.phase === 'show') { if (s.pt <= 0) this.next(s); }
    return {};
  },
  view(s, i) {
    const o = 1 - i;
    return { kind: 'chaos', you: i, names: s.P.map(p => p.name), phase: s.phase, i: s.i, n: N, sd: s.sd, seed: s.seed, mg: s.i >= 0 ? s.order[s.i] : null, sp: s.i >= 0 ? this.sp(s.i) : 1,
      left: s.phase === 'play' ? Math.max(0, s.pt - GRACE) : 0, dur: s.dur || 0, mine: s.cur[i], opDone: s.cur[o] != null, opRes: s.phase === 'show' || s.phase === 'over' ? s.cur[o] : null,
      ok: [s.ok[i], s.ok[o]] };
  },
};
