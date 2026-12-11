// Bombe weitergeben (3–6 Spieler). Der Server führt die Uhr. Nach 3 Sekunden schickt er die Restzeit
// NICHT mehr an die Handys – sonst ließe sie sich im Browser auslesen. Wer die Bombe beim Knall hat, ist raus.
const FUSE = 10, SHOW = 3, MINHOLD = 1, FLY = 0.45, PAUSE = 1.8;
module.exports = {
  id: 'bomb', name: 'Bombe weitergeben', realtime: true, minPlayers: 3, maxPlayers: 6, tickHz: 20, sendEvery: 2,
  create(players) {
    const s = { P: players.map(p => ({ ...p, in: true, place: null, err: 0, wait: 1 })), holder: -1, since: 0, t: 0, round: 0, phase: 'pause', pauseT: 1.5, flying: null, prev: -1, boom: null, rev: 0 };
    return s;
  },
  alive(s) { return s.P.map((p, i) => i).filter(i => s.P[i].in); },
  nextRound(s) {
    const A = this.alive(s); s.round++; s.t = 0; s.since = 0; s.flying = null; s.prev = -1; s.boom = null; s.phase = 'play';
    s.holder = A[Math.floor(Math.random() * A.length)];
    for (const p of s.P) { p.err = (Math.random() - .5) * 2 * (.25 + 1.1 * (1 - (p.sk || .6))); p.wait = MINHOLD + Math.random() * 1.8; }
    s.rev++;
  },
  pass(s, from, to) {
    if (s.phase !== 'play' || s.flying || s.holder !== from || !s.P[to] || !s.P[to].in || to === from) return 'Nicht möglich';
    if (s.since < MINHOLD) return 'Noch halten';
    s.flying = { to, left: FLY }; s.prev = from; s.holder = -1; s.rev++; return null;
  },
  input(s, seatIdx, d) { if (d && Number.isInteger(d.pass)) { const e = this.pass(s, seatIdx, d.pass); return e ? { error: e } : {}; } return { error: 'Ungültig' }; },
  forfeit(s, i) { if (!s.P[i].in) return; if (s.holder === i || (s.flying && s.flying.to === i)) { /* Bombe bleibt im Spiel */ } s.P[i].in = false; s.P[i].place = this.alive(s).length + 1; s.rev++; return this.check(s); },
  check(s) { const A = this.alive(s); if (A.length <= 1) return { end: A.length ? A[0] : null }; return {}; },
  bot(s, i, dt) {
    const p = s.P[i], est = FUSE - s.t + p.err; if (s.since < MINHOLD) return;
    const late = est <= MINHOLD + FLY + .4, trap = est <= MINHOLD + FLY + 1.1 && est > MINHOLD + FLY + .1;
    if (late || (trap && Math.random() < dt * 3) || (s.since >= p.wait && est > MINHOLD + FLY + 1.1 && Math.random() < dt * 2.5)) {
      const A = this.alive(s), opts = A.filter(j => j !== i && (j !== s.prev || A.length <= 2));
      this.pass(s, i, opts[Math.floor(Math.random() * opts.length)]);
    }
  },
  tick(s, dt) {
    if (s.phase === 'pause') { s.pauseT -= dt; if (s.pauseT <= 0) this.nextRound(s); return {}; }
    if (s.phase !== 'play') return {};
    s.t += dt; s.since += dt;
    if (s.flying) { s.flying.left -= dt; if (s.flying.left <= 0) { s.holder = s.flying.to; s.flying = null; s.since = 0; s.rev++; } }
    else if (s.holder >= 0 && s.P[s.holder].bot) this.bot(s, s.holder, dt);
    if (s.holder >= 0 && !s.P[s.holder].in) { const A = this.alive(s); s.holder = A[Math.floor(Math.random() * A.length)]; s.since = 0; }
    if (s.t >= FUSE) {
      const v = s.flying ? s.flying.to : s.holder; s.flying = null; s.P[v].in = false; s.P[v].place = this.alive(s).length + 1;
      s.boom = { seat: v, round: s.round }; s.phase = 'pause'; s.pauseT = PAUSE; s.holder = -1; s.rev++;
      const r = this.check(s); if (r.end !== undefined) s.phase = 'over'; return { ...r, event: { boom: v } };
    }
    return {};
  },
  view(s, i) {
    return { kind: 'bomb', you: i, round: s.round, phase: s.phase, players: s.P.map(p => ({ name: p.name, bot: !!p.bot, in: p.in })),
      holder: s.holder, flyingTo: s.flying ? s.flying.to : -1, holdLeft: s.holder >= 0 ? Math.max(0, MINHOLD - s.since) : 0,
      timer: s.phase === 'play' && s.t < SHOW ? Math.ceil(FUSE - s.t) : null, boom: s.boom, fuse: FUSE, show: SHOW, minHold: MINHOLD };
  },
};
