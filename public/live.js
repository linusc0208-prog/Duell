// Online-Ansichten für Nerven-Crash, Wer nimmt den Pot? und Trau dich.
// Der Server rechnet alles; die App zeichnet nur und schickt Knopfdrücke. Zwischen zwei Server-Ständen
// läuft die Uhr in der App weiter, damit alles flüssig aussieht.
const f2 = v => v.toFixed(2).replace('.', ',');
const liveT = () => { const s = M.state; return s.phase === 'run' || s.phase === 'fly' ? s.t + Math.min(0.25, (performance.now() - (M.at || 0)) / 1000) : s.t; };
const cents = x => Math.round(x * M.stake);
const buzz = p => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };
const LIVE = {};

// ---------- Nerven-Crash ----------
LIVE.nerve = {
  setup() {
    $('#board').innerHTML = `<div class="crash"><canvas id="ncv"></canvas><div class="mult cd" id="nmu">3</div><div class="tag" id="ntc"></div><div class="tag me" id="ntp"></div></div>
      <button class="go wide big2" id="nco" disabled>Aussteigen</button>
      <div class="reveal"><div class="rv" id="nrp"><small>Du</small><b>–</b></div><div class="rv" id="nrc"><small id="non">Gegner</small><b>–</b></div></div>
      <p class="mut small" style="text-align:center">Beide sehen dieselbe Rakete. Kurz bevor das Triebwerk versagt, stottert es immer: Flamme flackert, Rauch, Wackeln. Wer später aussteigt, ohne zu explodieren, holt die Runde. Wer zuerst 2 Runden hat, gewinnt.</p>`;
    $('#non').textContent = M.state.names[1 - M.seat];
    $('#nco').onclick = () => { send({ t: 'move', data: { exit: true } }); $('#nco').disabled = true; buzz(40); };
    this.smoke = []; this.boom = 0;
    const cv = $('#ncv'), c = cv.getContext('2d'), loop = () => { MX.raf = requestAnimationFrame(loop); this.draw(cv, c); }; loop();
  },
  render(ev) {
    const s = M.state, mu = $('#nmu'); if (!mu) return;
    $('#nco').disabled = M.ended || s.phase !== 'fly' || !!s.me;
    const tg = (el, o, who) => { el.classList.toggle('on', !!o); if (o) el.textContent = who + ' raus · ' + f2(o.m) + '×'; };
    tg($('#ntp'), s.me, 'Du'); tg($('#ntc'), s.op, s.names[1 - M.seat]);
    $('#msg').textContent = `Runde ${s.round} · ${s.score[0]} : ${s.score[1]}`;
    if (s.phase === 'count') { mu.className = 'mult cd'; mu.textContent = s.cnt || 'Los'; this.boom = 0; this.smoke = []; ['#nrp', '#nrc'].forEach(k => { $(k).classList.remove('w'); $(k + ' b').textContent = '–'; }); }
    if (s.phase === 'boom' || (s.phase === 'over' && s.last)) {
      const L = s.last; mu.className = 'mult dead'; mu.textContent = 'Explodiert bei ' + f2(L.crash) + '×';
      $('#nrp b').textContent = L.me ? f2(L.me) + '×' : 'explodiert'; $('#nrc b').textContent = L.op ? f2(L.op) + '×' : 'explodiert';
      $('#nrp').classList.toggle('w', L.w === 1); $('#nrc').classList.toggle('w', L.w === 2);
      if (ev === 'boom') { this.boom = .01; buzz(200); $('#msg').textContent = L.w === 1 ? 'Runde für dich!' : L.w === 2 ? 'Runde für den Gegner' : 'Gleichstand in dieser Runde'; }
    }
  },
  draw(cv, cx) {
    if (!M || M.game !== 'nerve') return; const s = M.state, r = cv.getBoundingClientRect();
    if (cv.width !== Math.round(r.width * 2)) { cv.width = Math.round(r.width * 2); cv.height = Math.round(r.height * 2); }
    const W = cv.width, H = cv.height, t = liveT(), Mf = a => Math.exp(.3 * a), mt = Math.max(6, t * 1.15), mm = Math.max(3, Mf(t) * 1.25);
    const X = a => a / mt * W * .88 + W * .05, Y = v => H - (v - 1) / (mm - 1) * H * .78 - H * .1;
    if (s.phase === 'fly') $('#nmu').className = 'mult', $('#nmu').textContent = f2(Mf(t)) + '×';
    cx.clearRect(0, 0, W, H);
    cx.fillStyle = 'rgba(255,255,255,.6)'; for (let k = 0; k < 40; k++) { const sx = ((k * 97.3 - t * 60 * (1 + k % 3)) % W + W) % W, sy = k * 53.7 % H; cx.fillRect(sx, sy, k % 5 ? 2 : 3, k % 5 ? 2 : 3); }
    if (s.phase === 'count') return;
    cx.beginPath(); for (let a = 0; a <= t; a += .03) a ? cx.lineTo(X(a), Y(Mf(a))) : cx.moveTo(X(a), Y(Mf(a)));
    cx.lineWidth = 6; cx.strokeStyle = this.boom ? '#ff5468' : '#4ea2ff'; cx.shadowColor = cx.strokeStyle; cx.shadowBlur = 20; cx.stroke(); cx.shadowBlur = 0;
    const mk = (o, col) => { if (!o) return; cx.beginPath(); cx.arc(X(o.t), Y(o.m), 10, 0, 7); cx.fillStyle = col; cx.fill(); };
    mk(s.me, '#4ea2ff'); mk(s.op, '#ff8a65');
    const x = X(t), y = Y(Mf(t)), warn = s.warn && !this.boom, ang = Math.atan2(Y(Mf(t)) - Y(Mf(Math.max(0, t - .05))), X(t) - X(Math.max(0, t - .05))) || -.5;
    this.smoke.forEach(q => { q.r += .5; q.a -= .012; cx.beginPath(); cx.arc(q.x, q.y, q.r, 0, 7); cx.fillStyle = `rgba(160,170,180,${Math.max(0, q.a)})`; cx.fill(); }); this.smoke = this.smoke.filter(q => q.a > 0);
    if (this.boom) { this.boom = Math.min(1, this.boom + .03); cx.beginPath(); cx.arc(x, y, 30 + this.boom * 90, 0, 7); cx.fillStyle = `rgba(255,120,60,${Math.max(0, .8 - this.boom)})`; cx.fill(); return; }
    cx.save(); cx.translate(x + (warn ? (Math.random() - .5) * 6 : 0), y + (warn ? (Math.random() - .5) * 6 : 0)); cx.rotate(ang);
    const fl = warn ? (Math.random() < .35 ? 4 : 10 + Math.random() * 24) : 22 + Math.sin(t * 40) * 4; cx.fillStyle = warn && Math.random() < .5 ? '#9aa3ab' : '#ffb547';
    cx.beginPath(); cx.moveTo(-22, -7); cx.lineTo(-22 - fl, 0); cx.lineTo(-22, 7); cx.fill();
    cx.fillStyle = '#e9eef2'; cx.beginPath(); cx.moveTo(-24, -11); cx.lineTo(14, -11); cx.quadraticCurveTo(34, 0, 14, 11); cx.lineTo(-24, 11); cx.closePath(); cx.fill();
    cx.fillStyle = '#ff5468'; cx.beginPath(); cx.moveTo(-24, -11); cx.lineTo(-32, -20); cx.lineTo(-16, -11); cx.moveTo(-24, 11); cx.lineTo(-32, 20); cx.lineTo(-16, 11); cx.fill();
    cx.fillStyle = '#4ea2ff'; cx.beginPath(); cx.arc(6, 0, 5, 0, 7); cx.fill(); cx.restore();
    if (warn && Math.random() < .5) this.smoke.push({ x: x - 30 * Math.cos(ang), y: y - 30 * Math.sin(ang), r: 6 + Math.random() * 8, a: .6 });
  },
};

// ---------- Wer nimmt den Pot? ----------
LIVE.foo = {
  setup() {
    $('#board').innerHTML = `<div class="foo" id="fx"><div class="fin2"><small>Pot</small><b id="fp">–</b><span id="fs">3</span></div>
      <div class="f2share"><div class="f2bar"><i id="sb"></i><em></em></div><div class="f2lbl"><span>Wer nimmt, bekommt <b id="shp">30 %</b> = <b id="shv"></b></span><span class="mut" id="shr"></span></div></div>
      <div class="ztrack big"><b id="zz"></b><i id="nn"></i></div><div class="pcl" id="pcl"></div></div>
      <button class="go wide big2" id="fout" disabled>POT NEHMEN</button>
      <p class="mut small" style="text-align:center">Beide zahlen laufend ein, der Pot wächst. Wer den Pot nimmt, beendet das Duell und bekommt seinen Anteil – der andere den Rest. Der Anteil steigt von 30 % auf 95 %. Zu früh genommen = weniger, als du eingezahlt hast. Nehmen klappt nur, wenn die Nadel im grünen Feld steht – daneben 2,5 s gesperrt. Nimmt keiner, wird geteilt.</p>`;
    $('#fout').onclick = () => { send({ t: 'move', data: { take: true } }); buzz(30); };
    this.miss = [0, 0];
    const loop = () => { MX.raf = requestAnimationFrame(loop); this.draw(); }; loop();
  },
  render() {
    const s = M.state; if (!$('#pcl')) return;
    if (s.miss[0] > this.miss[0]) { $('#pcl').textContent = 'Daneben – 2,5 s gesperrt!'; buzz(120); }
    else if (s.miss[1] > this.miss[1]) $('#pcl').textContent = `${s.names[1 - M.seat]} greift daneben – gesperrt!`;
    this.miss = s.miss.slice();
    if (s.taken) $('#pcl').textContent = s.taken.me ? 'Genommen!' : `${s.names[1 - M.seat]} nimmt den Pot!`;
    $('#msg').textContent = s.phase === 'count' ? 'Gleich geht’s los …' : '';
  },
  draw() {
    if (!M || M.game !== 'foo' || !$('#fp')) return; const s = M.state, t = liveT(), T = s.T, fee = 0.02;
    const C = 0.2 + 0.8 * Math.pow(Math.min(t, T) / T, 1.6), sh = Math.min(.95, .3 + .65 * Math.pow(Math.min(t, T) / T, 1.25));
    const u = (t * 110) % 200, x = u <= 100 ? u : 200 - u, zc = 50 + 30 * Math.sin(t * 1.1), c = cents(C), pot = 2 * c;
    const gain = Math.round(sh * pot * (1 - fee)) - c, lock = Math.max(0, s.lock - (performance.now() - (M.at || 0)) / 1000);
    $('#fp').textContent = eur(pot); $('#fs').textContent = s.phase === 'count' ? (s.cnt || 'Los') : Math.ceil(T - t) + ' s';
    $('#sb').style.width = (sh * 100) + '%'; $('#shp').textContent = Math.round(sh * 100) + ' %'; $('#shv').textContent = eur(Math.round(sh * pot * (1 - fee)));
    $('#shr').innerHTML = gain < 0 ? `Jetzt nehmen: <b class="neg">${eur(gain)}</b> – noch Verlust` : `Jetzt nehmen: <b class="pos">+${eur(gain)}</b>`;
    $('#nn').style.left = x + '%'; $('#zz').style.left = (zc - s.zw / 2) + '%'; $('#zz').style.width = s.zw + '%';
    $('#fx').style.setProperty('--heat', t / T);
    const b = $('#fout'); b.disabled = M.ended || s.phase !== 'run' || lock > 0; b.textContent = lock > 0 ? `Gesperrt ${f2(lock).slice(0, -1)} s` : 'POT NEHMEN';
  },
};

// ---------- Trau dich ----------
LIVE.dare = {
  setup() {
    $('#board').innerHTML = `<div class="crash nc short"><canvas id="dcv"></canvas><div class="mult cd" id="dmu">3</div><div class="tag" id="dtc"></div><div class="tag me" id="dtp"></div></div>
      <div class="reveal" style="margin-top:8px"><div class="rv" id="drp"><small>Du erspielt</small><b>–</b></div><div class="rv" id="drc"><small id="don">Gegner erspielt</small><b>–</b></div></div>
      <div class="d3goal" id="dgoal"></div>
      <div class="bal2" id="dpad"><div class="plank" id="dpl"><i class="bb" id="dbb"></i></div><i class="d3f" id="d3f"></i><small>Drück auf die Seite, die runter soll – dort rollt die Kugel hin. Mitte = schneller verdienen</small></div>
      <button class="go wide" id="dco" disabled style="margin-top:10px">Aussteigen</button>
      <p class="mut small" style="text-align:center">Solange deine Kugel oben bleibt, steigt dein Betrag – in der Mitte am schnellsten. Steigst du aus, ist er fest. Der andere muss dann mehr erspielen und selbst aussteigen. Fällt deine Kugel, solange der andere noch drin ist, gewinnt er. Wer gewinnt, bekommt den Betrag des anderen – höchstens ${eur(M.stake)}.</p>`;
    $('#don').textContent = M.state.names[1 - M.seat] + ' erspielt';
    const P = $('#dpad'), F = $('#d3f'); let lastS = 0, cur = 0;
    const setT = e => { const r = P.getBoundingClientRect(); cur = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1)); F.style.left = (50 + cur * 50) + '%'; F.classList.add('on');
      const now = performance.now(); if (now - lastS > 45) { lastS = now; send({ t: 'move', data: { tilt: +cur.toFixed(2) } }); } };
    P.onpointerdown = e => { e.preventDefault(); try { P.setPointerCapture(e.pointerId); } catch {} setT(e); };
    P.onpointermove = e => { if (e.buttons || e.pointerType === 'touch') setT(e); };
    P.onpointerup = P.onpointercancel = () => { F.classList.remove('on'); send({ t: 'move', data: { tilt: +cur.toFixed(2) } }); };
    $('#dco').onclick = () => { send({ t: 'move', data: { exit: true } }); $('#dco').disabled = true; buzz(40); };
    this.h = []; this.bp = this.bc = null; const cv = $('#dcv'), c = cv.getContext('2d'), loop = () => { MX.raf = requestAnimationFrame(loop); this.draw(cv, c); this.ball(); }; loop();
  },
  render() {
    const s = M.state; if (!$('#dco')) return;
    if (s.phase === 'run' || s.phase === 'over') { const l = this.h[this.h.length - 1]; if (!l || s.t > l[0]) this.h.push([s.t, s.me.v, s.op.v]); }
    const me = s.me, op = s.op, mv = cents(me.v), ov = cents(op.v), on = s.names[1 - M.seat];
    $('#drp b').textContent = eur(mv); $('#drc b').textContent = eur(ov);
    $('#dmu').className = 'mult' + (s.phase === 'count' ? ' cd' : ''); $('#dmu').textContent = s.phase === 'count' ? (s.cnt || 'Los') : 'Zusammen ' + eur(mv + ov);
    const tag = (el, st, v, who) => { el.classList.toggle('on', st !== 'in'); el.textContent = st === 'fell' ? who + ' runtergefallen' : who + ' raus · ' + eur(v); };
    tag($('#dtp'), me.st, mv, 'Du'); tag($('#dtc'), op.st, ov, on);
    $('#dgoal').innerHTML = op.st === 'out' && me.st === 'in' ? (mv > ov ? '<b class="ok">Du liegst vorn – jetzt aussteigen gewinnt!</b>' : `Ziel: mehr als <b>${eur(ov)}</b> · dir fehlen noch ${eur(ov - mv + 1)}`)
      : me.st === 'out' && op.st === 'in' ? `Du hast <b>${eur(mv)}</b> fest – ${esc(on)} braucht mehr` : '';
    this.bp = this.bc || { b: me.b, th: me.th, at: performance.now() }; this.bc = { b: me.b, th: me.th, at: performance.now() }; const bb = $('#dbb');
    bb.style.background = me.q > .7 ? '#3ddc84' : me.q > .35 ? '#ffc54d' : '#ff5468'; bb.classList.toggle('fall', me.st === 'fell');
    $('#dco').disabled = M.ended || s.phase !== 'run' || me.st !== 'in';
    $('#msg').textContent = s.phase === 'count' ? 'Halt die Kugel in der Mitte – dein Geld steigt' : '';
  },
  // Kugel und Wippe weich zwischen zwei Server-Ständen bewegen
  ball() {
    if (!this.bc || !$('#dbb')) return; const p = this.bp, c = this.bc, span = Math.max(40, c.at - p.at), k = Math.min(1, (performance.now() - c.at) / span);
    const b = p.b + (c.b - p.b) * k, th = p.th + (c.th - p.th) * k;
    $('#dpl').style.transform = `rotate(${th * 14}deg)`; $('#dbb').style.left = (50 + Math.max(-1.2, Math.min(1.2, b)) * 50) + '%';
  },
  draw(cv, cx) {
    if (!M || M.game !== 'dare') return; const r = cv.getBoundingClientRect();
    if (cv.width !== Math.round(r.width * 2)) { cv.width = Math.round(r.width * 2); cv.height = Math.round(r.height * 2); }
    const W = cv.width, H = cv.height, h = this.h, t = h.length ? h[h.length - 1][0] : 0, mt = Math.max(8, t * 1.15);
    const top = Math.max(.6, ...h.map(q => Math.max(q[1], q[2]))) * 1.15, X = a => a / mt * W * .9 + W * .05, Y = a => H - a / top * H * .86 - H * .07;
    cx.clearRect(0, 0, W, H);
    for (const [k, col] of [[2, '#ff8a65'], [1, '#4ea2ff']]) {
      if (!h.length) continue; cx.beginPath(); h.forEach((q, i) => i ? cx.lineTo(X(q[0]), Y(q[k])) : cx.moveTo(X(q[0]), Y(q[k])));
      cx.lineWidth = 6; cx.strokeStyle = col; cx.shadowColor = col; cx.shadowBlur = 14; cx.stroke(); cx.shadowBlur = 0;
      const q = h[h.length - 1]; cx.beginPath(); cx.arc(X(q[0]), Y(q[k]), 10, 0, 7); cx.fillStyle = col; cx.fill();
    }
  },
};
