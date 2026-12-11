// Sumo-Ring (3–6 Spieler). Der Server rechnet die komplette Physik (30× pro Sekunde).
// Die Handys schicken nur Joystick-Richtung und den Schubs-Knopf und zeigen die Positionen an.
const R0 = 200, RMIN = 78, SHRINK = 9, BR = 25, COOL = 1.1, TAU = Math.PI * 2, MAXT = 120;
module.exports = {
  id: 'sumo', name: 'Sumo-Ring', realtime: true, minPlayers: 3, maxPlayers: 6, tickHz: 30, sendEvery: 2,
  create(players) {
    const n = players.length;
    const E = players.map((p, i) => { const a = Math.PI / 2 + i * TAU / n; return { ...p, x: Math.cos(a) * R0 * .62, y: Math.sin(a) * R0 * .62, vx: 0, vy: 0, f: a + Math.PI, in: true, ch: 0, charging: false, chargeHeld: false, dash: 0, dpow: 1, cd: .5, last: null, mx: 0, my: 0, think: 0, tgt: null, chGoal: .4, place: null }; });
    return { E, R: R0, nextR: R0, shrinkAt: SHRINK, t: 0, started: false, startIn: 2, out: [] };
  },
  input(s, i, d) {
    const e = s.E[i]; if (!e || !e.in) return {};
    if (d.mx != null) { const mx = +d.mx || 0, my = +d.my || 0, l = Math.hypot(mx, my); e.mx = l > 1 ? mx / l : mx; e.my = l > 1 ? my / l : my; }
    if (d.charge === true) e.chargeHeld = true;
    if (d.charge === false) { if (e.chargeHeld) this.release(s, e); e.chargeHeld = false; }
    return {};
  },
  forfeit(s, i) { const e = s.E[i]; if (e.in) { e.in = false; e.place = s.E.filter(x => x.in).length + 1; } return this.check(s); },
  check(s) { const A = s.E.map((e, i) => i).filter(i => s.E[i].in); if (A.length <= 1) return { end: A.length ? A[0] : null }; return {}; },
  release(s, e) {
    if (!e.in || e.cd > 0 || !s.started) { e.ch = 0; e.charging = false; return; }
    const k = Math.min(1, e.ch / .7), imp = (260 + 300 * k) * (e.bot ? .9 : 1);
    e.vx += Math.cos(e.f) * imp; e.vy += Math.sin(e.f) * imp; e.dash = .28; e.dpow = 1 + k; e.cd = COOL; e.ch = 0; e.charging = false;
  },
  think(s, e) {
    const others = s.E.filter(o => o.in && o !== e), d0 = Math.hypot(e.x, e.y); if (!others.length) return;
    if (d0 > s.R - 55) { e.mx = -e.x / d0; e.my = -e.y / d0; e.tgt = null; e.charging = false; return; }
    for (const o of others) {
      const dx = e.x - o.x, dy = e.y - o.y, d = Math.hypot(dx, dy);
      if (d < 120 && (o.charging || o.dash > 0)) { const ang = Math.atan2(dy, dx), diff = Math.abs(((o.f - ang + Math.PI * 3) % TAU) - Math.PI);
        if (diff < .5 && Math.random() < .35 + .5 * e.sk) { const side = Math.random() < .5 ? 1 : -1; e.mx = Math.cos(ang + side * Math.PI / 2); e.my = Math.sin(ang + side * Math.PI / 2); e.charging = false; return; } }
    }
    let best = null, bs = 1e9;
    for (const o of others) { const d = Math.hypot(o.x - e.x, o.y - e.y), edge = s.R - Math.hypot(o.x, o.y), sc = d * .8 + edge * 1.3 + Math.random() * 60; if (sc < bs) { bs = sc; best = o; } }
    e.tgt = best; const dx = best.x - e.x, dy = best.y - e.y, d = Math.hypot(dx, dy), bl = Math.max(1, Math.hypot(best.x, best.y));
    const gx = best.x - best.x / bl * 70, gy = best.y - best.y / bl * 70;
    if (d > 130) { const a = Math.atan2(gy - e.y, gx - e.x); e.mx = Math.cos(a); e.my = Math.sin(a); e.charging = false; }
    else { e.mx = dx / d * .4; e.my = dy / d * .4; if (s.t > 2.5 && e.cd <= 0 && !e.charging && Math.random() < .35 + .35 * e.sk) { e.charging = true; e.chGoal = .25 + Math.random() * .45; } }
  },
  tick(s, dt) {
    if (!s.started) { s.startIn -= dt; if (s.startIn <= 0) s.started = true; return {}; }
    s.t += dt; const events = [];
    if (s.t >= s.shrinkAt && s.R > RMIN) { s.shrinkAt = s.t + SHRINK; s.nextR = Math.max(RMIN, s.R * .84); events.push('shrink'); }
    if (s.R > s.nextR) s.R = Math.max(s.nextR, s.R - dt * 26);
    for (const e of s.E) {
      if (!e.in) { e.x += e.vx * dt; e.y += e.vy * dt; e.vx *= .92; e.vy *= .92; continue; }
      if (e.bot) { if ((e.think -= dt) <= 0) { e.think = .12 + (1 - e.sk) * .18; this.think(s, e); } if (e.charging) { e.ch += dt; if (e.ch >= e.chGoal || !e.tgt) this.release(s, e); } }
      else { e.charging = e.chargeHeld && e.cd <= 0; if (e.charging) e.ch = Math.min(.7, e.ch + dt); }
      const spd = (e.charging ? 95 : 175) * (e.bot ? .92 + .1 * e.sk : 1), acc = e.charging ? 6 : 9, damp = e.dash > 0 ? .15 : 1;
      if (e.mx || e.my) { e.vx += (e.mx * spd - e.vx) * Math.min(1, acc * dt * damp); e.vy += (e.my * spd - e.vy) * Math.min(1, acc * dt * damp); }
      else { e.vx *= 1 - Math.min(1, 5 * dt); e.vy *= 1 - Math.min(1, 5 * dt); }
      let fa = null; if (e.bot && e.charging && e.tgt) fa = Math.atan2(e.tgt.y - e.y, e.tgt.x - e.x); else if (e.mx || e.my) fa = Math.atan2(e.my, e.mx);
      if (fa != null) { const da = ((fa - e.f + Math.PI * 3) % TAU) - Math.PI; e.f += Math.max(-10 * dt, Math.min(10 * dt, da)); }
      e.x += e.vx * dt; e.y += e.vy * dt; e.dash = Math.max(0, e.dash - dt); e.cd = Math.max(0, e.cd - dt);
    }
    const A = s.E.filter(e => e.in);
    for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) {
      const a = A[i], b = A[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      if (d < BR * 2 && d > .01) {
        const nx = dx / d, ny = dy / d, ov = BR * 2 - d; a.x -= nx * ov / 2; a.y -= ny * ov / 2; b.x += nx * ov / 2; b.y += ny * ov / 2;
        const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rv < 0) {
          const pa = a.dash > 0 ? a.dpow * 1.6 : 1, pb = b.dash > 0 ? b.dpow * 1.6 : 1, J = -rv * .9;
          b.vx += nx * J * pa / (pa + pb) * 2; b.vy += ny * J * pa / (pa + pb) * 2; a.vx -= nx * J * pb / (pa + pb) * 2; a.vy -= ny * J * pb / (pa + pb) * 2;
          if (a.dash > 0) { b.vx += nx * 120 * a.dpow; b.vy += ny * 120 * a.dpow; b.last = a.seatIdx; }
          if (b.dash > 0) { a.vx -= nx * 120 * b.dpow; a.vy -= ny * 120 * b.dpow; a.last = b.seatIdx; }
          if (a.last == null) a.last = b.seatIdx; if (b.last == null) b.last = a.seatIdx;
          if (Math.abs(rv) > 120) events.push('hit');
        }
      }
    }
    for (const e of A) if (Math.hypot(e.x, e.y) > s.R + BR * .6) { e.in = false; e.place = s.E.filter(x => x.in).length + 1; s.out.push({ who: e.seatIdx, by: e.last }); events.push('out'); }
    const r = this.check(s); if (r.end !== undefined) return { ...r, events };
    if (s.t > MAXT) return { end: null, events };
    return { events };
  },
  view(s, i) {
    return { kind: 'sumo', you: i, t: s.t, started: s.started, R: s.R, nextR: s.nextR, shrinkIn: Math.max(0, s.shrinkAt - s.t), rmin: RMIN, r0: R0, br: BR,
      E: s.E.map(e => [Math.round(e.x), Math.round(e.y), +e.f.toFixed(2), e.in ? 1 : 0, e.charging ? +(e.ch / .7).toFixed(2) : 0, +e.cd.toFixed(2)]),
      names: s.E.map(e => e.name), out: s.out.slice(-3) };
  },
};
