// Schlangen-Arena und Loch-Arena online (bis 8 Spieler, freie Plätze in der Demo mit Bots).
// Jeder zahlt seinen Einsatz ein und startet mit 20 % davon; die restlichen 80 % liegen als Münzen in der Arena.
// Münzen vom Boden gibt es nur bis zum eigenen Einsatz – Gewinn nur durch Erledigen anderer.
// Wer erwischt wird, verliert seinen Einsatz. Auszahlen (Knopf halten) geht jederzeit.
// Am Ende werden alle, die noch drin sind, ausgezahlt; was noch auf dem Boden liegt, wird unter ihnen geteilt.
// Der Server rechnet die ganze Welt; die Handys bekommen nur Positionen und Änderungen.
const TAU = Math.PI * 2, R2 = (a, b) => a + Math.random() * (b - a);
const COLS = ['#ff5468', '#3ddc84', '#ffc54d', '#b48cff', '#ff9f4d', '#4ee0e0', '#ff6fae', '#9be15d'];
const CV = 0.8 / 80; // Wert einer Münze (Anteil vom Einsatz)

function make(mode) {
  const SNK = mode === 'snake', WS = SNK ? 2300 : 2200, T = SNK ? 120 : 90;
  const G = {
    id: SNK ? 'snakeio' : 'holeio', name: SNK ? 'Schlangen-Arena' : 'Loch-Arena', realtime: true, minPlayers: 2, maxPlayers: 8, tickHz: 20, sendEvery: 2, arena: true,
    create(players) {
      const s = { mode, WS, T, t: 0, phase: 'count', pt: 3, seq: 0, ev: [], sent: {}, nid: 1, cents: new Map(), orbs: new Map(), food: [], objs: [], rev: 0 };
      s.P = players.map((p, i) => {
        const a = i / players.length * TAU + R2(-.2, .2), rr = WS * .32;
        const e = { ...p, in: true, place: null, col: p.bot ? COLS[i % COLS.length] : '#4ea2ff', x: WS / 2 + Math.cos(a) * rr, y: WS / 2 + Math.sin(a) * rr,
          a: a + Math.PI, ta: a + Math.PI, val: .2, kills: 0, path: [], len: SNK ? 32 : 0, r: SNK ? 10 : 22, mass: 0, prot: 3, boost: false, alive: true, out: null, think: 0, skill: .35 + Math.random() * .5 + .2 * (p.sk || .6), hold: 0 };
        if (SNK) for (let k = e.len * 2; k > 0; k--) e.path.push({ x: e.x - Math.cos(e.a) * k * 4, y: e.y - Math.sin(e.a) * k * 4 });
        return e;
      });
      for (let i = 0; i < 80 * players.length; i++) this.addCent(s);
      if (SNK) for (let i = 0; i < 220; i++) s.food.push([R2(20, WS - 20) | 0, R2(20, WS - 20) | 0, +R2(3, 6.5).toFixed(1), i % COLS.length]);
      else {
        const B = 200, ST = 46, pk = a => a[Math.floor(Math.random() * a.length)];
        const add = (x, y, sz, k, col) => s.objs.push({ id: s.objs.length, x: Math.round(x), y: Math.round(y), s: Math.round(sz), k, col, gone: false });
        for (let bx = 0; bx < WS; bx += B) for (let by = 0; by < WS; by += B) {
          const x0 = bx + ST / 2, y0 = by + ST / 2, bw = B - ST, r = Math.random();
          if (r < .35) add(x0 + bw / 2, y0 + bw / 2, R2(46, 70), 'house', pk(['#c98a6a', '#b5a58f', '#8fa6b8', '#d6c08a']));
          else if (r < .6) for (let k = 0; k < 6; k++) add(x0 + R2(10, bw - 10), y0 + R2(10, bw - 10), R2(9, 16), 'tree', '#2f8a45');
          else for (let k = 0; k < 3; k++) add(x0 + R2(14, bw - 14), y0 + R2(14, bw - 14), R2(16, 26), 'box', pk(['#e0b070', '#cfd8df', '#ff8a65']));
          for (let k = 0; k < 2; k++) add(bx + R2(0, B), by + ST / 4, R2(14, 22), 'car', pk(COLS));
          for (let k = 0; k < 4; k++) add(bx + R2(0, B), by + R2(0, B), R2(4, 8), 'bit', pk(['#ffd27a', '#cfd8df', '#9be15d']));
        }
      }
      return s;
    },
    emit(s, e) { s.ev.push([++s.seq, ...e]); if (s.ev.length > 6000) s.ev.splice(0, 2000); },
    addCent(s) { const id = s.nid++; s.cents.set(id, [R2(30, WS - 30) | 0, R2(30, WS - 30) | 0]); return id; },
    addOrb(s, x, y, v, r) { const id = s.nid++, o = [Math.round(x), Math.round(y), v, +r.toFixed(1)]; s.orbs.set(id, o); this.emit(s, ['o+', id, o[0], o[1], +v.toFixed(4), o[3]]); },
    grab(e, v) { if (e.val >= 1 - 1e-9) return false; e.val += Math.min(v, 1 - e.val); return true; },
    // ----- Eingaben -----
    input(s, i, d) {
      const e = s.P[i]; if (!d || !e.alive) return {};
      if (d.mx != null) { const mx = +d.mx, my = +d.my; if (Number.isFinite(mx) && Number.isFinite(my) && Math.hypot(mx, my) > .05) e.ta = Math.atan2(my, mx); }
      if (d.boost != null) e.boost = !!d.boost && SNK;
      if (d.cash) { if (s.phase !== 'run') return { error: 'Noch nicht' }; this.out(s, e, 'cash'); return this.check(s); }
      return {};
    },
    forfeit(s, i) { const e = s.P[i]; if (e.alive) this.kill(s, e, null, 'Aufgegeben'); return this.check(s); },
    // ----- Ausscheiden -----
    out(s, e, why) { if (!e.alive) return; e.alive = false; e.in = false; e.out = why; e.place = s.P.filter(p => p.alive).length + 1; this.emit(s, ['x', s.P.indexOf(e)]); },
    kill(s, v, k, how) {
      if (!v.alive) return; const vi = s.P.indexOf(v);
      if (SNK) { const n = Math.max(6, Math.floor(v.path.length / 6)); for (let i = 0; i < n; i++) { const q = v.path[Math.floor(i * v.path.length / n)] || v; this.addOrb(s, q.x + R2(-8, 8), q.y + R2(-8, 8), v.val / n, 7 + Math.min(6, v.val / n * 4)); } }
      else if (k) { k.val += v.val; k.mass += v.mass * .6 + 250; }
      if (!SNK && !k) { /* Loch ohne Täter: Geld bleibt als Münzen liegen */ const n = Math.max(4, Math.round(v.val / CV)); for (let i = 0; i < n; i++) this.addOrb(s, v.x + R2(-60, 60), v.y + R2(-60, 60), v.val / n, 6); }
      if (k) k.kills++;
      v.val = 0; this.emit(s, ['k', vi, k ? s.P.indexOf(k) : -1, how || '']);
      v.alive = false; v.in = false; v.out = 'dead'; v.place = s.P.filter(p => p.alive).length + 1;
    },
    // Ende, wenn die Zeit um ist oder kein Mensch mehr in der Arena ist
    check(s) {
      if (s.phase === 'over') return {};
      const humansIn = s.P.some(p => !p.bot && p.alive);
      if (s.t >= T || !humansIn || s.P.filter(p => p.alive).length === 0) { s.phase = 'over'; this.texts(s); const w = this.winner(s); return { end: w, reason: s.t >= T ? 'Zeit um' : 'Arena beendet' }; }
      return {};
    },
    // ----- Abrechnung -----
    money(s, stake, feePct) {
      const n = s.P.length, pot = n * stake, raw = s.P.map(p => p.out === 'dead' ? 0 : Math.round(p.val * stake));
      const alive = s.P.map((p, i) => i).filter(i => !s.P[i].out);
      const left = Math.max(0, pot - raw.reduce((a, b) => a + b, 0));
      if (alive.length) { const each = Math.floor(left / alive.length); alive.forEach(i => raw[i] += each); }
      const pay = raw.map(v => v > stake ? v - Math.round((v - stake) * feePct / 100) : v);
      let sum = pay.reduce((a, b) => a + b, 0); if (sum > pot) pay[pay.indexOf(Math.max(...pay))] -= sum - pot;
      return pay;
    },
    payouts(s, stake, feePct) { return this.money(s, stake, feePct); },
    winner(s) { let b = null, bv = -1; s.P.forEach((p, i) => { const v = p.out === 'dead' ? -1 : p.val; if (v > bv) { bv = v; b = i; } }); return b; },
    texts(s) { s.endText = {}; s.P.forEach((p, i) => { s.endText[i] = p.out === 'dead' ? (p.killedBy ? `${p.killedBy} hat dich erwischt – dein Einsatz ist weg` : 'Erwischt – dein Einsatz ist weg') : p.out === 'cash' ? `Ausgezahlt mit ${(p.val * 100).toFixed(0)} % deines Einsatzes · ${p.kills} erledigt` : `Zeit um – ausgezahlt · ${p.kills} erledigt`; }); },
    // Meldung für einen Spieler, der schon vor dem Ende raus ist (erwischt oder ausgezahlt)
    early(s, i, stake, feePct) {
      const p = s.P[i];
      if (p.out === 'dead') return { result: 'lose', net: -stake, reason: p.killedBy ? `${p.killedBy} hat dich erwischt – dein Einsatz ist weg` : 'Erwischt – dein Einsatz ist weg' };
      const v = Math.round(p.val * stake), net = v > stake ? v - Math.round((v - stake) * feePct / 100) - stake : v - stake;
      return { result: net > 0 ? 'win' : net < 0 ? 'lose' : 'draw', net, reason: `Ausgezahlt · ${p.kills} erledigt` };
    },
    resync(s, i) { delete s.sent[i]; },
    // ----- Schlange -----
    bodyHit(s, x, y, r, skip) {
      for (const o of s.P) { if (!o.alive || o === skip) continue; const bb = o.bb, m = r + o.r + 30; if (bb && (x < bb[0] - m || x > bb[2] + m || y < bb[1] - m || y > bb[3] + m)) continue;
        const P = o.path, st = Math.max(2, Math.round(o.r / 5)); for (let i = P.length - 1; i >= 0; i -= st) { const q = P[i]; if (Math.abs(q.x - x) < r + o.r && Math.abs(q.y - y) < r + o.r && Math.hypot(q.x - x, q.y - y) < r * .75 + o.r * .75) return o; } }
      return null;
    },
    sMove(s, e, dt) {
      const da = ((e.ta - e.a + Math.PI * 3) % TAU) - Math.PI, tr = (e.bot ? 3.4 : 4.2) * dt; e.a += Math.max(-tr, Math.min(tr, da));
      if (e.boost && (e.len <= 20 || e.val < .05)) e.boost = false;
      const sp = (e.bot ? 160 : 170) * (e.boost ? 1.8 : 1);
      if (e.boost) { e.len -= 2.6 * dt; e.bd = (e.bd || 0) + dt; if (e.bd > .14) { e.bd = 0; const q = e.path[0], lost = Math.min(e.val, .03 * .14); e.val -= lost; if (q) this.addOrb(s, q.x + R2(-5, 5), q.y + R2(-5, 5), lost, 6); } }
      e.x += Math.cos(e.a) * sp * dt; e.y += Math.sin(e.a) * sp * dt;
      const lp = e.path[e.path.length - 1]; if (!lp || Math.hypot(e.x - lp.x, e.y - lp.y) >= 4) { e.path.push({ x: e.x, y: e.y }); const mx = Math.floor(e.len * 2); if (e.path.length > mx) e.path.splice(0, e.path.length - mx); }
      if (!e.bbT || (e.bbT -= dt) <= 0) { e.bbT = .1; let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of e.path) { if (q.x < a) a = q.x; if (q.y < b) b = q.y; if (q.x > c) c = q.x; if (q.y > d) d = q.y; } e.bb = [a, b, c, d]; }
      e.r = 8 + Math.sqrt(e.len) * .8;
    },
    sThink(s, e) {
      const cand = [0, -.45, .45, -.9, .9, -1.4, 1.4]; let best = null, bs = -1e9;
      for (const d of cand) { const a = e.a + d; let sc = -Math.abs(d) * 8; for (const L of [40, 85, 140]) { const x = e.x + Math.cos(a) * L, y = e.y + Math.sin(a) * L; if (x < 40 || y < 40 || x > WS - 40 || y > WS - 40 || this.bodyHit(s, x, y, e.r + 8, null)) { sc -= 1000 / L * 40; break; } } if (sc > bs) { bs = sc; best = a; } }
      if (bs < -20) { e.ta = best; return; }
      let tx = null, ty = null, bd = 1e9;
      const prey = s.P.filter(p => p.alive && !p.bot && p !== e);
      for (const me of prey) if (e.len > 28 && Math.random() < .35 * e.skill) { const d = Math.hypot(me.x - e.x, me.y - e.y); if (d < 300) { tx = me.x + Math.cos(me.a) * 110; ty = me.y + Math.sin(me.a) * 110; bd = 0; break; } }
      e.boost = bd === 0 && e.len > 34 && Math.random() < .6;
      if (tx == null) for (const o of s.orbs.values()) { const d = Math.hypot(o[0] - e.x, o[1] - e.y); if (d < 520 && d < bd) { bd = d; tx = o[0]; ty = o[1]; } }
      if (tx == null && e.val < 1 && s.cents.size) { const arr = [...s.cents.values()]; for (let k = 0; k < 40; k++) { const q = arr[Math.floor(Math.random() * arr.length)]; const d = Math.hypot(q[0] - e.x, q[1] - e.y); if (d < bd) { bd = d; tx = q[0]; ty = q[1]; } } }
      if (tx == null) for (let k = 0; k < 40; k++) { const f = s.food[Math.floor(Math.random() * s.food.length)]; const d = Math.hypot(f[0] - e.x, f[1] - e.y); if (d < bd) { bd = d; tx = f[0]; ty = f[1]; } }
      if (tx != null) e.ta = Math.atan2(ty - e.y, tx - e.x);
    },
    // ----- Loch -----
    hMove(s, e, dt) { const sp = Math.max(85, 200 - e.r * .7); e.a += (((e.ta - e.a + Math.PI * 3) % TAU) - Math.PI) * Math.min(1, dt * 10); e.x = Math.max(e.r, Math.min(WS - e.r, e.x + Math.cos(e.ta) * sp * dt)); e.y = Math.max(e.r, Math.min(WS - e.r, e.y + Math.sin(e.ta) * sp * dt)); e.r = 22 + Math.sqrt(e.mass) * .55; },
    hThink(s, e) {
      let tx = null, ty = null, bd = 1e9, flee = null;
      for (const o of s.P) { if (!o.alive || o === e) continue; const d = Math.hypot(o.x - e.x, o.y - e.y); if (o.r > e.r * 1.12 && d < o.r + 240) { flee = o; break; } if (e.r > o.r * 1.12 && d < 380 && d < bd && Math.random() < .6 + .4 * e.skill) { bd = d; tx = o.x; ty = o.y; } }
      if (flee) { e.ta = Math.atan2(e.y - flee.y, e.x - flee.x) + R2(-.4, .4); return; }
      if (tx == null && e.val < 1 && s.cents.size && Math.random() < .5) { const arr = [...s.cents.values()]; for (let k = 0; k < 40; k++) { const q = arr[Math.floor(Math.random() * arr.length)]; const d = Math.hypot(q[0] - e.x, q[1] - e.y); if (d < bd) { bd = d; tx = q[0]; ty = q[1]; } } }
      if (tx == null) for (let k = 0; k < 70; k++) { const o = s.objs[Math.floor(Math.random() * s.objs.length)]; if (o.gone || o.s > e.r * .82) continue; const d = Math.hypot(o.x - e.x, o.y - e.y); if (d < bd) { bd = d; tx = o.x; ty = o.y; } }
      if (tx == null) { tx = R2(200, WS - 200); ty = R2(200, WS - 200); }
      e.ta = Math.atan2(ty - e.y, tx - e.x);
    },
    tick(s, dt) {
      if (s.phase === 'over') return {};
      if (s.phase === 'count') { s.pt -= dt; if (s.pt <= 0) { s.phase = 'run'; s.rev++; } return {}; }
      s.t += dt;
      for (const e of s.P) {
        if (!e.alive) continue; e.prot = Math.max(0, e.prot - dt);
        if (e.bot && (e.think -= dt) <= 0) { e.think = SNK ? .18 : .25; SNK ? this.sThink(s, e) : this.hThink(s, e); }
        SNK ? this.sMove(s, e, dt) : this.hMove(s, e, dt);
      }
      if (SNK) {
        for (const e of s.P) {
          if (!e.alive) continue; const ei = s.P.indexOf(e);
          if (e.x < 0 || e.y < 0 || e.x > WS || e.y > WS) { e.killedBy = 'Die Wand'; this.kill(s, e, null, 'wall'); continue; }
          const o = e.prot > 0 ? null : this.bodyHit(s, e.x + Math.cos(e.a) * e.r * .6, e.y + Math.sin(e.a) * e.r * .6, e.r, e);
          if (o) { e.killedBy = o.name; this.kill(s, e, o); continue; }
          for (let i = 0; i < s.food.length; i++) { const f = s.food[i]; if (Math.abs(f[0] - e.x) < e.r + 8 && Math.abs(f[1] - e.y) < e.r + 8 && Math.hypot(f[0] - e.x, f[1] - e.y) < e.r + f[2] + 4) { e.len += .45; s.food[i] = [R2(20, WS - 20) | 0, R2(20, WS - 20) | 0, +R2(3, 6.5).toFixed(1), i % COLS.length]; this.emit(s, ['f', i, ...s.food[i]]); } }
          for (const [id, q] of s.cents) if (Math.abs(q[0] - e.x) < e.r + 8 && Math.abs(q[1] - e.y) < e.r + 8 && Math.hypot(q[0] - e.x, q[1] - e.y) < e.r + 7 && this.grab(e, CV)) { e.len += .6; s.cents.delete(id); this.emit(s, ['c-', id, ei]); }
          for (const [id, o2] of s.orbs) if (Math.hypot(o2[0] - e.x, o2[1] - e.y) < e.r + o2[3] + 6) { e.val += o2[2]; e.len += 2; s.orbs.delete(id); this.emit(s, ['o-', id, ei]); }
        }
      } else {
        for (const e of s.P) {
          if (!e.alive) continue; const ei = s.P.indexOf(e);
          for (const [id, q] of s.cents) if (Math.abs(q[0] - e.x) < e.r && Math.abs(q[1] - e.y) < e.r && Math.hypot(q[0] - e.x, q[1] - e.y) < e.r - 3 && this.grab(e, CV)) { e.mass += 8; s.cents.delete(id); this.emit(s, ['c-', id, ei]); }
          for (const [id, o2] of s.orbs) if (Math.hypot(o2[0] - e.x, o2[1] - e.y) < e.r - 3) { e.val += o2[2]; s.orbs.delete(id); this.emit(s, ['o-', id, ei]); }
          for (const o of s.objs) { if (o.gone || Math.abs(o.x - e.x) > e.r + o.s || Math.abs(o.y - e.y) > e.r + o.s) continue;
            if (o.s < e.r * .85 && Math.hypot(o.x - e.x, o.y - e.y) < e.r - o.s * .25) { o.gone = true; e.mass += o.s * o.s * .5; this.emit(s, ['g', o.id, ei]); } }
        }
        for (const a of s.P) { if (!a.alive) continue; for (const b of s.P) { if (a === b || !b.alive) continue; if (b.prot <= 0 && a.r > b.r * 1.12 && Math.hypot(a.x - b.x, a.y - b.y) < a.r - b.r * .4) { b.killedBy = a.name; this.kill(s, b, a); } } }
      }
      return this.check(s);
    },
    ents(s) { return s.P.map(e => [Math.round(e.x), Math.round(e.y), +e.a.toFixed(2), SNK ? +e.len.toFixed(1) : +e.r.toFixed(1), +e.val.toFixed(4), (e.alive ? 1 : 0) | (e.boost ? 2 : 0) | (e.prot > 0 ? 4 : 0) | (e.out === 'cash' ? 8 : 0), e.kills]); },
    view(s, i) {
      const base = { kind: 'arena', mode, you: i, t: s.t, T, phase: s.phase, cnt: s.phase === 'count' ? Math.ceil(s.pt) : 0, ents: this.ents(s), seq: s.seq };
      const last = s.sent[i], oldest = s.ev.length ? s.ev[0][0] : s.seq + 1;
      s.sent[i] = s.seq;
      if (last == null || last < oldest - 1) {
        return { ...base, full: true, WS, names: s.P.map(p => p.name), cols: s.P.map(p => p.col), bots: s.P.map(p => !!p.bot),
          cents: [...s.cents].map(([id, q]) => [id, q[0], q[1]]), orbs: [...s.orbs].map(([id, o]) => [id, o[0], o[1], +o[2].toFixed(4), o[3]]),
          food: SNK ? s.food : null, objs: SNK ? null : s.objs.filter(o => !o.gone).map(o => [o.id, o.x, o.y, o.s, o.k, o.col]),
          paths: SNK ? s.P.map(e => e.path.filter((q, k) => k % 2 === 0).map(q => [Math.round(q.x), Math.round(q.y)])) : null };
      }
      return { ...base, ev: s.ev.filter(e => e[0] > last).map(e => e.slice(1)) };
    },
  };
  return G;
}
module.exports = [make('snake'), make('hole')];
