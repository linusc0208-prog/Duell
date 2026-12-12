// Schlangen-Arena und Loch-Arena online. Der Server schickt Positionen und Änderungen (Münzen weg, Futter neu …),
// die App baut daraus die Welt und zeichnet sie flüssig zwischen zwei Server-Ständen.
const COINS = {};
function coinSpr(r) {
  const k = Math.max(3, Math.round(r)); if (COINS[k]) return COINS[k];
  const cv = document.createElement('canvas'); cv.width = cv.height = k * 2 + 6; const g = cv.getContext('2d'), m = k + 3;
  g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.arc(m + 1.5, m + 2, k, 0, 7); g.fill();
  const gr = g.createRadialGradient(m - k * .3, m - k * .3, 1, m, m, k); gr.addColorStop(0, '#fff1b3'); gr.addColorStop(.5, '#ffc54d'); gr.addColorStop(1, '#d99a1e');
  g.fillStyle = gr; g.beginPath(); g.arc(m, m, k, 0, 7); g.fill(); g.strokeStyle = 'rgba(160,100,10,.7)'; g.lineWidth = Math.max(1, k * .18); g.beginPath(); g.arc(m, m, k * .62, 0, 7); g.stroke();
  return COINS[k] = cv;
}
const coin = (c, x, y, r, sy = 1) => { const sp = coinSpr(r), h = sp.width / 2; c.drawImage(sp, x - h, y - h * sy, sp.width, sp.height * sy); };
// Spur in gleichmäßigen 4-Pixel-Schritten auffüllen, damit der Körper geschlossen aussieht (auch bei wenigen Bildern pro Sekunde)
const addTrail = (tr, x, y) => { const l = tr[tr.length - 1]; if (!l) { tr.push({ x, y }); return; } const d = Math.hypot(x - l.x, y - l.y); if (d < 4) return; if (d > 200) { tr.push({ x, y }); return; } const n = Math.floor(d / 4); for (let k = 1; k <= n; k++) tr.push({ x: l.x + (x - l.x) * k / n, y: l.y + (y - l.y) * k / n }); };
const shade = (h, p) => { const n = parseInt(h.slice(1), 16), f = x => Math.max(0, Math.min(255, Math.round(x * (1 + p)))); return `rgb(${f(n >> 16)},${f(n >> 8 & 255)},${f(n & 255)})`; };

const ARENA = {
  setup() {
    const SNK = M.game === 'snakeio';
    $('#board').innerHTML = `<div class="arenaw"><canvas id="ac"></canvas>
      <div class="ahud2"><div class="aval"><small>Dein Geld</small><b id="av">–</b><span id="ak"></span><em id="adp"></em></div><div class="atime" id="at"></div></div>
      <div class="alb" id="lb"></div><div class="akf" id="kf"></div>
      <div class="ajoy" id="ajoy"><i></i></div>${SNK ? '<button class="aboost" id="aboost">Boost<small>kostet Geld</small></button>' : ''}
      <button class="acash" id="acash"><span>Halten zum Auszahlen</span><i id="acb"></i></button><div class="aov on" id="aov">3</div></div>
      <p class="mut small" style="text-align:center">Du startest mit 20 % deines Einsatzes. Münzen vom Boden gibt es nur bis zu deinem Einsatz – Gewinn nur, wenn du andere erledigst. ${SNK ? 'Fährst du mit dem Kopf in eine andere Schlange oder an den Rand, bist du raus.' : 'Größere Löcher schlucken kleinere.'} Auszahlen geht jederzeit (Knopf 1,5 s halten).</p>`;
    $('#rs').style.display = 'none';
    this.W = { ok: false, seq: -1, trails: [], feed: [], fx: [], cam: null };
    this.apply(M.state);
    // Joystick
    const J = $('#ajoy'), K = J.querySelector('i'); let lastS = 0;
    const setJ = e => { const r = J.getBoundingClientRect(), R = r.width / 2, dx = e.clientX - r.left - R, dy = e.clientY - r.top - R, l = Math.hypot(dx, dy), k = l > R * .8 ? R * .8 / l : 1; K.style.transform = `translate(${dx * k}px,${dy * k}px)`;
      const now = performance.now(); if (l > R * .12 && now - lastS > 60) { lastS = now; send({ t: 'move', data: { mx: +(dx / l).toFixed(2), my: +(dy / l).toFixed(2) } }); } };
    J.onpointerdown = e => { e.preventDefault(); try { J.setPointerCapture(e.pointerId); } catch {} J.classList.add('on'); setJ(e); };
    J.onpointermove = e => { if (J.classList.contains('on')) setJ(e); };
    J.onpointerup = J.onpointercancel = () => { J.classList.remove('on'); K.style.transform = ''; };
    const keyDir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    this.kd = e => { if (keyDir[e.key]) { e.preventDefault(); send({ t: 'move', data: { mx: keyDir[e.key][0], my: keyDir[e.key][1] } }); } if (e.key === ' ' && SNK) { e.preventDefault(); send({ t: 'move', data: { boost: e.type === 'keydown' } }); } };
    addEventListener('keydown', this.kd); addEventListener('keyup', this.kd);
    const B = $('#aboost'); if (B) { B.onpointerdown = e => { e.preventDefault(); send({ t: 'move', data: { boost: true } }); }; ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => B.addEventListener(ev, () => send({ t: 'move', data: { boost: false } }))); }
    const C = $('#acash'); this.hold = 0; this.holding = false; this.cashed = false;
    C.onpointerdown = e => { e.preventDefault(); this.holding = true; }; ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => C.addEventListener(ev, () => { this.holding = false; }));
    const cv = $('#ac'), c = cv.getContext('2d'); this.lastF = performance.now();
    const loop = () => { MX.raf = requestAnimationFrame(loop); if (!$('#ac')) { removeEventListener('keydown', this.kd); removeEventListener('keyup', this.kd); return; } this.frame(cv, c); }; loop();
  },
  render() { this.apply(M.state); },
  apply(s) {
    const W = this.W; if (!s || s.kind !== 'arena') return;
    if (s.full) {
      Object.assign(W, { ok: true, WS: s.WS, names: s.names, cols: s.cols, bots: s.bots, cents: new Map(s.cents.map(q => [q[0], [q[1], q[2]]])), orbs: new Map(s.orbs.map(o => [o[0], o.slice(1)])),
        food: s.food, objs: s.objs ? new Map(s.objs.map(o => [o[0], { x: o[1], y: o[2], s: o[3], k: o[4], col: o[5] }])) : null, falling: [] });
      W.trails = (s.paths || s.ents.map(() => [])).map(p => { const tr = []; p.forEach(q => addTrail(tr, q[0], q[1])); return tr; });
    } else if (W.ok && s.ev) {
      for (const e of s.ev) {
        const [ty, a, b, c, d, f] = e;
        if (ty === 'c-') { const q = W.cents.get(a); W.cents.delete(a); if (q && b === M.seat) this.pop('+', q); }
        else if (ty === 'o+') W.orbs.set(a, [b, c, d, f]);
        else if (ty === 'o-') W.orbs.delete(a);
        else if (ty === 'f') W.food[a] = [b, c, d, f];
        else if (ty === 'g') { const o = W.objs && W.objs.get(a); if (o) { W.objs.delete(a); W.falling.push({ o, to: b, t: 0 }); } }
        else if (ty === 'k') { const v = a, k = b, ent = s.ents[v]; this.burst(ent[0], ent[1], W.cols[v]); W.trails[v] = [];
          this.feed(k === M.seat ? `Du hast ${W.names[v]} erledigt${M.game === 'snakeio' ? ' – sammel das Geld ein!' : '!'}` : v === M.seat ? (k >= 0 ? `${W.names[k]} hat dich erwischt` : 'Gegen die Wand') : `${k >= 0 ? W.names[k] : 'Die Wand'} erledigt ${W.names[v]}`);
          if (k === M.seat) buzz([30, 30, 60]); if (v === M.seat) buzz(250); }
        else if (ty === 'x') { if (a !== M.seat) this.feed(`${W.names[a]} hat sich ausgezahlt`); W.trails[a] = []; }
      }
    }
    // Zwischenspeicher der letzten Server-Stände mit Spielzeit – gezeichnet wird leicht verzögert und dazwischen weich übergeblendet
    const now = performance.now() / 1000, off = s.t - now;
    if (s.full || W.off == null || off > W.off) W.off = off; else W.off += (off - W.off) * .05;
    if (!W.buf || s.full) W.buf = []; W.buf.push({ t: s.t, ents: s.ents }); if (W.buf.length > 12) W.buf.shift();
    W.cur = s.ents; W.curAt = performance.now(); W.t = s.t; W.T = s.T; W.phase = s.phase; W.cnt = s.cnt;
  },
  feed(t) { this.W.feed.unshift({ t, ts: performance.now() }); this.W.feed = this.W.feed.slice(0, 4); },
  pop() {},
  burst(x, y, col) { for (let i = 0; i < 26; i++) { const a = Math.random() * 6.28, v = 80 + Math.random() * 240; this.W.fx.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, col, r: 3 + Math.random() * 5 }); } },
  // Position eines Spielers zwischen den letzten beiden Server-Ständen
  pos(i, now) {
    const W = this.W, B = W.buf, rt = now / 1000 + W.off - .12; // 0,12 s hinter dem neuesten Stand
    let a = B[B.length - 1], b = a, k = 0;
    for (let j = B.length - 1; j > 0; j--) if (B[j - 1].t <= rt) { a = B[j - 1]; b = B[j]; k = b.t > a.t ? Math.max(0, Math.min(1, (rt - a.t) / (b.t - a.t))) : 1; break; }
    if (B.length > 1 && rt < B[0].t) { a = b = B[0]; }
    const p = a.ents[i], q = b.ents[i], lerp = (x, y) => x + (y - x) * k; let da = q[2] - p[2]; da = ((da + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    return { x: lerp(p[0], q[0]), y: lerp(p[1], q[1]), a: p[2] + da * k, sz: lerp(p[3], q[3]), val: q[4], fl: q[5], kills: q[6] };
  },
  frame(cv, c) {
    const W = this.W; if (!W.ok || !M || !M.state) return; const SNK = M.game === 'snakeio', now = performance.now(), dt = Math.min(.05, (now - this.lastF) / 1000); this.lastF = now;
    const r = cv.getBoundingClientRect(), DPR = Math.min(1.5, devicePixelRatio || 1); if (cv.width !== Math.round(r.width * DPR)) { cv.width = Math.round(r.width * DPR); cv.height = Math.round(r.height * DPR); }
    const CW = cv.width, CH = cv.height, WS = W.WS, TAU = Math.PI * 2;
    const P = W.cur.map((e, i) => this.pos(i, now)), me = P[M.seat];
    // Spuren der Schlangen aus den Kopfpositionen nachziehen
    if (SNK) P.forEach((p, i) => { if (!(p.fl & 1)) return; const tr = W.trails[i] || (W.trails[i] = []); addTrail(tr, p.x, p.y); const mx = Math.floor(p.sz * 2); if (tr.length > mx) tr.splice(0, tr.length - mx); });
    // Kamera
    const rr = SNK ? 8 + Math.sqrt(me.sz) * .8 : me.sz, tz = (SNK ? Math.max(.62, 1.05 - me.sz / 700) : Math.max(.58, 1.15 - (me.sz - 22) / 260)) * (r.width < 500 ? .85 : 1);
    if (!W.cam) W.cam = { x: me.x, y: me.y, z: tz }; const cam = W.cam; cam.z += (tz - cam.z) * .04; if (me.fl & 1) { cam.x += (me.x - cam.x) * .2; cam.y += (me.y - cam.y) * .2; }
    const z = cam.z * DPR; c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = SNK ? '#1a0d14' : '#23282e'; c.fillRect(0, 0, CW, CH); c.setTransform(z, 0, 0, z, CW / 2 - cam.x * z, CH / 2 - cam.y * z);
    const vx0 = cam.x - CW / 2 / z, vy0 = cam.y - CH / 2 / z, vx1 = cam.x + CW / 2 / z, vy1 = cam.y + CH / 2 / z, vis = (x, y, m) => x > vx0 - m && x < vx1 + m && y > vy0 - m && y < vy1 + m;
    const label = (i, x, y) => { c.font = `700 ${i === M.seat ? 15 : 13}px system-ui,sans-serif`; c.textAlign = 'center'; c.lineWidth = 4; c.strokeStyle = 'rgba(0,0,0,.6)'; const tx = `${i === M.seat ? 'Du' : W.names[i]} · ${eur(Math.round(P[i].val * M.stake))}`; c.strokeText(tx, x, y); c.fillStyle = i === M.seat ? '#9ccbff' : '#fff'; c.fillText(tx, x, y); };
    const tt = now / 1000;
    if (SNK) {
      c.fillStyle = '#0d1822'; c.fillRect(0, 0, WS, WS); c.strokeStyle = 'rgba(120,170,220,.06)'; c.lineWidth = 2;
      for (let gx = Math.max(0, Math.floor(vx0 / 60) * 60); gx < Math.min(WS, vx1); gx += 60) { c.beginPath(); c.moveTo(gx, Math.max(0, vy0)); c.lineTo(gx, Math.min(WS, vy1)); c.stroke(); }
      for (let gy = Math.max(0, Math.floor(vy0 / 60) * 60); gy < Math.min(WS, vy1); gy += 60) { c.beginPath(); c.moveTo(Math.max(0, vx0), gy); c.lineTo(Math.min(WS, vx1), gy); c.stroke(); }
      c.strokeStyle = 'rgba(255,84,104,.25)'; c.lineWidth = 30; c.strokeRect(0, 0, WS, WS); c.strokeStyle = '#ff5468'; c.lineWidth = 8; c.strokeRect(0, 0, WS, WS);
      const FC = ['#ff5468', '#3ddc84', '#ffc54d', '#b48cff', '#ff9f4d', '#4ee0e0', '#ff6fae', '#9be15d'];
      for (const f of W.food) { if (!vis(f[0], f[1], 10)) continue; c.fillStyle = FC[f[3] % FC.length]; c.globalAlpha = .25; c.beginPath(); c.arc(f[0], f[1], f[2] * 2.2, 0, TAU); c.fill(); c.globalAlpha = .95; c.beginPath(); c.arc(f[0], f[1], f[2], 0, TAU); c.fill(); }
      c.globalAlpha = 1;
      for (const o of W.orbs.values()) if (vis(o[0], o[1], 20)) coin(c, o[0], o[1], o[3], .85 + .15 * Math.sin(tt * 6 + o[0]));
      for (const q of W.cents.values()) if (vis(q[0], q[1], 8)) coin(c, q[0], q[1], 6, .75 + .25 * Math.sin(tt * 5 + q[1]));
      P.forEach((e, i) => {
        if (!(e.fl & 1)) return; const tr = W.trails[i], n = tr.length, rad = 8 + Math.sqrt(e.sz) * .8, col = W.cols[i], dark = shade(col, -.28), lite = shade(col, .35);
        c.globalAlpha = e.fl & 4 ? .45 + .3 * Math.sin(tt * 20) : 1;
        const stp = Math.max(2, Math.round(rad / 4));
        if (e.fl & 2) { c.fillStyle = col; c.globalAlpha = .25; c.beginPath(); c.arc(e.x, e.y, rad * 2.2, 0, TAU); c.fill(); c.globalAlpha = 1; }
        for (let k = 0; k < n; k += stp) { const q = tr[k]; c.fillStyle = ((n - k) >> 3) % 2 ? col : dark; c.beginPath(); c.arc(q.x, q.y, rad, 0, TAU); c.fill(); }
        const g = c.createRadialGradient(e.x - rad * .3, e.y - rad * .3, 1, e.x, e.y, rad * 1.25); g.addColorStop(0, lite); g.addColorStop(1, col); c.fillStyle = g; c.beginPath(); c.arc(e.x, e.y, rad * 1.18, 0, TAU); c.fill();
        const ex = Math.cos(e.a), ey = Math.sin(e.a); for (const sd of [-1, 1]) { const ox = e.x + ex * rad * .45 - ey * sd * rad * .5, oy = e.y + ey * rad * .45 + ex * sd * rad * .5; c.fillStyle = '#fff'; c.beginPath(); c.arc(ox, oy, rad * .36, 0, TAU); c.fill(); c.fillStyle = '#0b1016'; c.beginPath(); c.arc(ox + ex * rad * .15, oy + ey * rad * .15, rad * .18, 0, TAU); c.fill(); }
        c.globalAlpha = 1; label(i, e.x, e.y - rad - 16);
      });
    } else {
      const B = 200, ST = 46;
      for (let bx = Math.floor(vx0 / B) * B; bx < vx1; bx += B) for (let by = Math.floor(vy0 / B) * B; by < vy1; by += B) {
        if (bx < 0 || by < 0 || bx >= WS || by >= WS) continue;
        c.fillStyle = '#3c434b'; c.fillRect(bx, by, B, B); c.fillStyle = '#9aa3ab'; c.fillRect(bx + ST / 2 - 6, by + ST / 2 - 6, B - ST + 12, B - ST + 12); c.fillStyle = ((bx + by) / B) % 3 ? '#5e8f52' : '#737b84'; c.fillRect(bx + ST / 2, by + ST / 2, B - ST, B - ST);
        c.fillStyle = 'rgba(255,255,255,.55)'; for (let k = 0; k < 5; k++) c.fillRect(bx + ST / 2 + 8 + k * 9, by + 2, 5, ST / 2 - 8);
      }
      const order = P.map((e, i) => i).filter(i => P[i].fl & 1).sort((a, b) => P[a].sz - P[b].sz);
      for (const i of order) { const e = P[i]; if (!vis(e.x, e.y, e.sz + 20)) continue; const g = c.createRadialGradient(e.x, e.y, e.sz * .1, e.x, e.y, e.sz); g.addColorStop(0, '#000'); g.addColorStop(.7, '#020406'); g.addColorStop(.92, '#141b22'); g.addColorStop(1, '#2a333c');
        c.fillStyle = g; c.beginPath(); c.arc(e.x, e.y, e.sz, 0, TAU); c.fill(); c.globalAlpha = e.fl & 4 ? .4 + .3 * Math.sin(tt * 20) : 1; c.strokeStyle = W.cols[i]; c.lineWidth = 4; c.beginPath(); c.arc(e.x, e.y, e.sz + 2, 0, TAU); c.stroke(); c.globalAlpha = 1; }
      for (const q of W.cents.values()) if (vis(q[0], q[1], 8)) coin(c, q[0], q[1], 6, .75 + .25 * Math.sin(tt * 5 + q[1]));
      for (const o of W.orbs.values()) if (vis(o[0], o[1], 10)) coin(c, o[0], o[1], o[3], .85);
      const drawObj = (o, x, y, sc, rot, al) => { const s = o.s * sc; c.save(); c.translate(x, y); c.rotate(rot); c.globalAlpha = al;
        if (sc === 1) { c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.ellipse(s * .2, s * .25, s * .6, s * .45, 0, 0, TAU); c.fill(); }
        if (o.k === 'tree') { c.fillStyle = '#1f5e30'; c.beginPath(); c.arc(0, 0, s / 2, 0, TAU); c.fill(); c.fillStyle = '#2f8a45'; c.beginPath(); c.arc(-s * .08, -s * .1, s * .38, 0, TAU); c.fill(); }
        else if (o.k === 'car') { c.fillStyle = o.col; c.beginPath(); c.roundRect(-s * .6, -s * .32, s * 1.2, s * .64, s * .18); c.fill(); c.fillStyle = 'rgba(170,210,240,.75)'; c.fillRect(-s * .08, -s * .25, s * .32, s * .5); }
        else if (o.k === 'house') { const h = s * .28; c.fillStyle = shade(o.col, -.35); c.fillRect(-s / 2, -s / 2, s, s); c.fillStyle = o.col; c.fillRect(-s / 2 + 3, -s / 2 - h - 3, s - 6, s - 6); c.fillStyle = 'rgba(255,230,150,.55)'; for (let k = 0; k < 3; k++) c.fillRect(-s / 2 + 6 + k * (s - 12) / 3, -s / 2 - h + 4, (s - 12) / 3 - 4, h - 8); }
        else { c.fillStyle = shade(o.col, -.25); c.fillRect(-s / 2, -s / 2 + s * .15, s, s * .85); c.fillStyle = o.col; c.fillRect(-s / 2, -s / 2, s, s * .8); }
        c.restore(); };
      const VO = [...W.objs.values()].filter(o => vis(o.x, o.y, o.s + 20)).sort((a, b) => a.y - b.y);
      for (const o of VO) drawObj(o, o.x, o.y, 1, 0, 1);
      W.falling = W.falling.filter(f => { f.t += dt * 2.5; if (f.t >= 1) return false; const h = P[f.to] || f.o, q = f.t; drawObj(f.o, f.o.x + (h.x - f.o.x) * q * q, f.o.y + (h.y - f.o.y) * q * q, 1 - q * .9, q * 2.5, 1 - q * .6); return true; });
      for (const i of order) label(i, P[i].x, P[i].y - P[i].sz - 14);
    }
    for (const f of W.fx) { f.t += dt; f.x += f.vx * dt; f.y += f.vy * dt; f.vx *= .94; f.vy *= .94; c.globalAlpha = Math.max(0, 1 - f.t * 1.6); c.fillStyle = f.col; c.beginPath(); c.arc(f.x, f.y, f.r * (1 - f.t * .6), 0, TAU); c.fill(); }
    c.globalAlpha = 1; W.fx = W.fx.filter(f => f.t < .65);
    // Minikarte
    c.setTransform(1, 0, 0, 1, 0, 0); const MS = 80 * DPR, mx = CW - MS - 10 * DPR, my = CH - MS - 140 * DPR;
    c.fillStyle = 'rgba(8,16,26,.72)'; c.beginPath(); c.roundRect(mx, my, MS, MS, 10 * DPR); c.fill();
    P.forEach((e, i) => { if (!(e.fl & 1)) return; c.fillStyle = i === M.seat ? '#4ea2ff' : 'rgba(255,255,255,.55)'; c.beginPath(); c.arc(mx + 4 * DPR + e.x / WS * (MS - 8 * DPR), my + 4 * DPR + e.y / WS * (MS - 8 * DPR), (i === M.seat ? 3.5 : 2.2) * DPR, 0, TAU); c.fill(); });
    // Anzeigen
    const val = Math.round(me.val * M.stake);
    $('#av').textContent = eur(val); $('#ak').textContent = me.kills ? `${me.kills} erledigt` : '';
    $('#adp').textContent = me.val >= .999 ? 'Voll – mehr nur durchs Erledigen' : `Sammeln bis ${eur(M.stake)} (noch ${eur(M.stake - val)})`;
    const left = Math.max(0, W.T - W.t - (W.phase === 'run' ? (now - W.curAt) / 1000 : 0)); $('#at').textContent = Math.ceil(left) + ' s';
    const ov = $('#aov'); ov.classList.toggle('on', W.phase === 'count'); if (W.phase === 'count') ov.textContent = W.cnt || 'Los';
    if (!this.lbT || now - this.lbT > 300) { this.lbT = now; const top = P.map((e, i) => [i, e]).filter(([, e]) => e.fl & 1).sort((a, b) => b[1].val - a[1].val).slice(0, 5);
      $('#lb').innerHTML = top.map(([i, e], k) => `<div class="${i === M.seat ? 'me' : ''}"><span>${k + 1}. ${esc(i === M.seat ? 'Du' : W.names[i])}</span><b>${eur(Math.round(e.val * M.stake))}</b></div>`).join('') + `<small>${P.filter(e => e.fl & 1).length} in der Arena</small>`;
      $('#kf').innerHTML = W.feed.filter(f => now - f.ts < 4000).map(f => `<div>${esc(f.t)}</div>`).join(''); }
    // Auszahlen: 1,5 s halten
    if (this.holding && W.phase === 'run' && (me.fl & 1) && !this.cashed) { this.hold += dt; if (this.hold >= 1.5) { this.cashed = true; send({ t: 'move', data: { cash: true } }); buzz(40); } } else this.hold = Math.max(0, this.hold - dt * 2);
    $('#acb').style.width = (this.hold / 1.5 * 100) + '%';
  },
};
LIVE.snakeio = ARENA; LIVE.holeio = ARENA;
