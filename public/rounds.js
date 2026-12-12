// Online-Ansichten für die Runden-Duelle (Augenmaß und Timing). Beide bekommen dieselbe Aufgabe,
// die App zeigt sie an und schickt die Antwort. Bewertet wird auf dem Server.
const RG = {};
const ans = d => send({ t: 'move', data: d });
const fmt1 = v => v.toFixed(1).replace('.', ',');

LIVE.rounds = {
  setup() {
    $('#board').innerHTML = `<div class="rhead"><span id="rround"></span><span id="rleft"></span></div><div id="rarea"></div>
      <div class="rstat" id="rstat"></div>
      <div class="reveal"><div class="rv" id="rme"><small>Du</small><b>–</b></div><div class="rv" id="rop"><small>${esc(M.state.names[1 - M.seat])}</small><b>–</b></div></div>
      <div class="rtruth" id="rtruth"></div><p class="mut small" style="text-align:center" id="rhint"></p>`;
    this.key = ''; const g = RG[M.state.game]; $('#rhint').textContent = g.hint;
    const loop = () => { MX.raf = requestAnimationFrame(loop); this.tickUI(); if (g.frame) g.frame(); }; loop();
  },
  render() {
    const s = M.state, g = RG[s.game]; if (!$('#rarea')) return;
    const key = s.round + ':' + s.phase;
    $('#rround').textContent = s.round ? (s.mode === 'total' ? `Aufgabe ${s.round} von ${s.total}` : `Runde ${s.round}`) : 'Gleich geht’s los';
    $('#msg').textContent = s.mode === 'total' ? `Punkte ${s.score[0]} : ${s.score[1]}` : `${s.score[0]} : ${s.score[1]} · wer zuerst ${s.need} hat`;
    if (key !== this.key) {
      const prev = this.key; this.key = key;
      if (s.phase === 'show' || (s.phase === 'answer' && !prev.startsWith(s.round + ':show'))) { ['#rme', '#rop'].forEach(k => { $(k).classList.remove('w'); $(k + ' b').textContent = '–'; }); $('#rtruth').textContent = ''; }
      if (s.phase === 'show' || s.phase === 'answer') g.build($('#rarea'), s.task, s.phase);
    }
    $('#rstat').textContent = s.phase === 'answer' ? (s.mine ? (s.opDone ? '' : 'Warte auf den Gegner …') : s.opDone ? 'Der Gegner hat schon geantwortet' : '') : s.phase === 'show' ? 'Gut hinschauen …' : '';
    if ((s.phase === 'result' || s.phase === 'over') && s.res) {
      const r = s.res; $('#rme b').textContent = r.me; $('#rop b').textContent = r.op;
      $('#rme').classList.toggle('w', r.w === 1 || (r.w === 0 && s.game === 'est')); $('#rop').classList.toggle('w', r.w === 2 || (r.w === 0 && s.game === 'est'));
      $('#rtruth').textContent = r.truth || ''; if (g.reveal && this.revealed !== key) { this.revealed = key; g.reveal($('#rarea'), r); buzz(r.w === 1 ? 40 : 15); }
    }
  },
  tickUI() {
    if (!M || !M.state || M.state.kind !== 'rounds') return; const s = M.state, el = $('#rleft'); if (!el) return;
    const left = Math.max(0, s.left - (performance.now() - (M.at || 0)) / 1000);
    el.textContent = s.phase === 'answer' && !s.mine ? Math.ceil(left) + ' s' : ''; el.classList.toggle('hot', left < 5);
  },
};
['stop', 'half', 'hue', 'est', 'circle', 'percept'].forEach(k => LIVE[k] = LIVE.rounds);

// ---------- Stoppuhr-Duell ----------
RG.stop = {
  hint: 'Jede Runde eine andere Zielzeit. Nach 3 Sekunden wird die Uhr unsichtbar – ab da zählt dein Zeitgefühl. Wer näher am Ziel stoppt, holt die Runde.',
  build(a, t) {
    a.innerHTML = `<div class="swbox"><div class="swt" id="swt">0,00</div><small>Ziel: genau <b>${f2(t.tg)}</b> Sekunden</small></div><button class="go wide" id="swb">Start</button>`;
    this.t0 = null; this.done = false;
    $('#swb').onclick = () => {
      if (this.done) return;
      if (this.t0 == null) { this.t0 = performance.now(); ans({ live: 'start' }); $('#swb').textContent = 'Stopp'; }
      else { this.done = true; ans({ stop: true }); $('#swb').disabled = true; $('#swb').textContent = 'Gestoppt'; $('#swt').textContent = f2((performance.now() - this.t0) / 1000); $('#swt').classList.remove('hid'); }
    };
  },
  frame() { if (this.t0 == null || this.done || !$('#swt')) return; const e = (performance.now() - this.t0) / 1000; const el = $('#swt'); if (e < 3) el.textContent = f2(e); else if (!el.classList.contains('hid')) { el.classList.add('hid'); el.textContent = '?,??'; } },
};

// ---------- Genau die Mitte ----------
RG.half = {
  hint: 'Tipp genau auf die Mitte des Balkens – nach Augenmaß. Wer näher dran ist, holt die Runde.',
  build(a, t) {
    a.innerHTML = `<div class="halfz" id="hz"><div class="hbar" style="left:${t.X}%;width:${t.L}%"></div></div>`;
    let on = true; $('#hz').onclick = e => { if (!on) return; on = false; const r = $('#hz').getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 100; $('#hz').insertAdjacentHTML('beforeend', `<i class="hm p" style="left:${x}%"></i>`); ans({ x }); };
  },
  reveal(a, r) { const z = $('#hz'); if (!z || !r.reveal) return; const op = r.reveal.xs[1 - M.seat]; if (op != null) z.insertAdjacentHTML('beforeend', `<i class="hm c" style="left:${op}%"></i>`); z.insertAdjacentHTML('beforeend', `<i class="hm t" style="left:${r.reveal.mid}%"></i>`); },
};

// ---------- Farbgedächtnis ----------
const hsl = v => `hsl(${v} 75% 55%)`;
RG.hue = {
  hint: 'Merk dir die Farbe – nach 2 Sekunden verschwindet sie. Stell sie dann aus dem Gedächtnis nach. Wer genauer ist, holt die Runde.',
  build(a, t, ph) {
    if (ph === 'show') { a.innerHTML = `<div class="swatches"><div class="swc" style="background:${hsl(t.H)}">Merk dir diese Farbe</div></div>`; return; }
    a.innerHTML = `<div class="swatches"><div class="swc" id="hst">?</div><div class="swc" id="hsy" style="background:${hsl(t.start)}">Deine Farbe</div></div>
      <input class="hue" id="hsl" type="range" min="0" max="359" value="${t.start}" aria-label="Farbton"><button class="go wide" id="hok">Bestätigen</button>`;
    $('#hsl').oninput = () => $('#hsy').style.background = hsl($('#hsl').value);
    $('#hok').onclick = () => { $('#hok').disabled = true; $('#hsl').disabled = true; ans({ h: +$('#hsl').value }); };
  },
  reveal(a, r) { const st = $('#hst'); if (st && r.reveal) { st.style.background = hsl(r.reveal.H); st.textContent = 'Ziel'; } },
};

// ---------- Schätz-Duell ----------
RG.est = {
  hint: 'Wer näher an der richtigen Zahl liegt, holt den Punkt. Gleich nah = Punkt für beide. Wer zuerst 2 Punkte hat und vorne liegt, gewinnt.',
  build(a, t) {
    a.innerHTML = `<div class="qcard"><h3>${esc(t.q)}</h3></div><form class="numrow" id="qf"><input id="qv" type="number" inputmode="decimal" placeholder="Deine Schätzung" aria-label="Deine Schätzung"><button class="go">Abgeben</button></form>`;
    $('#qf').onsubmit = e => { e.preventDefault(); const v = Number(String($('#qv').value).replace(',', '.')); if ($('#qv').value === '' || !isFinite(v)) return; $('#qv').disabled = true; $('#qf').querySelector('button').disabled = true; ans({ v }); };
  },
};

// ---------- Perfekter Kreis ----------
RG.circle = {
  hint: 'Zeichne mit einem Zug einen möglichst perfekten Kreis. Wer runder zeichnet, holt die Runde.',
  build(a) {
    a.innerHTML = `<div class="drawc"><canvas id="ccv"></canvas><div class="pct" id="cpc">Zeichne hier einen Kreis</div></div>`;
    const cv = $('#ccv'), c = cv.getContext('2d'); let pts = [], on = true, drawing = false, W = 0;
    const size = () => { W = cv.width = cv.height = cv.clientWidth * 2; };
    const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
    const paint = col => { c.clearRect(0, 0, W, W); c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x * W, y * W) : c.moveTo(x * W, y * W)); c.lineWidth = 10; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = col || '#4ea2ff'; c.stroke(); };
    cv.onpointerdown = e => { if (!on) return; e.preventDefault(); size(); try { cv.setPointerCapture(e.pointerId); } catch {} drawing = true; pts = [pos(e)]; $('#cpc').textContent = ''; };
    cv.onpointermove = e => { if (!drawing) return; pts.push(pos(e)); paint(); };
    cv.onpointerup = () => { if (!drawing) return; drawing = false; if (pts.length < 15) return toast('Zu kurz – zeichne einen ganzen Kreis', true);
      const step = Math.max(1, Math.ceil(pts.length / 500)); on = false; ans({ pts: pts.filter((p, i) => i % step === 0).map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]) }); paint('#9fb3c8'); };
    this.retry = () => { on = true; pts = []; c.clearRect(0, 0, W, W); $('#cpc').textContent = 'Nochmal – größer und ganz herum'; };
  },
  reveal(a, r) { const p = $('#cpc'); if (p) p.textContent = r.me; },
};

// ---------- Bauchgefühl ----------
const PW = 720, PH = 540, PAPER = '#f4efe6', INK = '#1d2733', MUTC = '#9a9488', BLU = '#2a6fdb', ORA = '#ff7a3d';
const PNAME = { count: 'Menge', track: 'Flugbahn', angle: 'Winkel', tempo: 'Takt', split: 'Teilen' };
RG.percept = {
  hint: '5 Aufgaben: Menge schätzen, Flugbahn, Winkel, Takt und Teilen. Jede gibt bis zu 100 Punkte. Wer am Ende mehr Punkte hat, gewinnt.',
  build(a, t, ph) {
    if (!this.cv || !a.contains(this.cv)) { a.innerHTML = `<div class="pname" id="pname"></div><div class="pcv"><canvas id="pcv" width="${PW}" height="${PH}"></canvas></div><div id="pin"></div>`; this.cv = $('#pcv'); this.c = this.cv.getContext('2d'); }
    $('#pname').textContent = PNAME[t.k]; $('#pin').innerHTML = ''; const cv = this.cv; cv.onpointerdown = cv.onpointermove = cv.onpointerup = null; this.anim = null; this.task = t; this.reveal2 = null;
    this.bg(); (this[t.k] || (() => {})).call(this, t, ph);
  },
  bg() { this.c.fillStyle = PAPER; this.c.fillRect(0, 0, PW, PH); },
  txt(s, x, y, sz = 30, col = INK, w = 800) { const c = this.c; c.fillStyle = col; c.font = `${w} ${sz}px system-ui,sans-serif`; c.textAlign = 'center'; c.fillText(s, x, y); },
  lp(e) { const r = this.cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * PW, (e.clientY - r.top) / r.height * PH]; },
  frame() { if (this.anim) this.anim(performance.now()); },
  count(t, ph) {
    const c = this.c;
    if (ph === 'show') { c.fillStyle = INK; t.pts.forEach(([x, y]) => { c.beginPath(); c.arc(x, y, 8, 0, 7); c.fill(); }); const t0 = performance.now(); this.anim = now => { const q = Math.min(1, (now - t0) / 2600); c.fillStyle = PAPER; c.fillRect(0, 0, PW, 10); c.fillStyle = ORA; c.fillRect(0, 0, PW * (1 - q), 8); }; return; }
    this.txt('Wie viele Punkte waren es?', PW / 2, PH / 2 - 30, 34); this.txt('?', PW / 2, PH / 2 + 90, 120, 'rgba(29,39,51,.12)');
    $('#pin').innerHTML = `<form class="numrow" id="pf"><input id="pv" type="number" inputmode="numeric" placeholder="Anzahl"><button class="go">OK</button></form>`;
    $('#pf').onsubmit = e => { e.preventDefault(); const v = Number($('#pv').value); if ($('#pv').value === '' || !isFinite(v)) return; $('#pf').querySelectorAll('input,button').forEach(x => x.disabled = true); ans({ v }); };
  },
  track(t, ph) {
    if (ph === 'show') { this.txt('Flugbahn – gleich fliegt der Ball', PW / 2, PH / 2, 30, MUTC, 700); return; }
    const c = this.c, TT = 2 * -t.vy / t.g, pos = a => [t.x0 + t.vx * a, t.y0 + t.vy * a + t.g * a * a / 2];
    const ground = () => { c.strokeStyle = INK; c.lineWidth = 4; c.beginPath(); c.moveTo(20, t.y0 + 14); c.lineTo(PW - 20, t.y0 + 14); c.stroke(); };
    const t0 = performance.now(); let asked = false;
    this.anim = now => { const a = (now - t0) / 1000; if (asked) return; this.bg(); ground();
      if (a < TT * t.vis) { const [x, y] = pos(a); c.fillStyle = ORA; c.beginPath(); c.arc(x, y, 16, 0, 7); c.fill(); return; }
      asked = true; this.txt('Tipp, wo er landet', PW / 2, 70, 32);
      this.cv.onpointerdown = e => { const [x] = this.lp(e); this.cv.onpointerdown = null; c.fillStyle = BLU; c.fillRect(x - 3, t.y0 - 60, 6, 74); ans({ x }); }; };
    this.reveal2 = r => { if (this.task.k === 'track' && r.reveal) { c.fillStyle = ORA; c.beginPath(); c.arc(r.reveal.xl, t.y0, 14, 0, 7); c.fill(); } };
  },
  angle(t, ph) {
    const c = this.c, cx0 = PW / 2, cy0 = PH * .78, L = 260; let a = 0, drag = false, fixed = ph !== 'answer';
    const dr = tg => { this.bg(); this.txt(`${t.tg}°`, PW / 2, 90, 64); c.strokeStyle = 'rgba(29,39,51,.15)'; c.lineWidth = 2; c.beginPath(); c.arc(cx0, cy0, L, Math.PI, 0); c.stroke();
      c.strokeStyle = MUTC; c.setLineDash([12, 10]); c.lineWidth = 4; c.beginPath(); c.moveTo(cx0, cy0); c.lineTo(cx0 + L, cy0); c.stroke(); c.setLineDash([]);
      if (tg != null) { const r = tg * Math.PI / 180; c.strokeStyle = ORA; c.lineWidth = 5; c.beginPath(); c.moveTo(cx0, cy0); c.lineTo(cx0 + L * Math.cos(r), cy0 - L * Math.sin(r)); c.stroke(); }
      c.strokeStyle = BLU; c.lineWidth = 8; c.lineCap = 'round'; c.beginPath(); c.moveTo(cx0, cy0); c.lineTo(cx0 + L * Math.cos(a * Math.PI / 180), cy0 - L * Math.sin(a * Math.PI / 180)); c.stroke(); c.fillStyle = INK; c.beginPath(); c.arc(cx0, cy0, 10, 0, 7); c.fill(); };
    const set = e => { if (fixed) return; const [x, y] = this.lp(e); a = Math.max(0, Math.min(180, Math.atan2(cy0 - y, x - cx0) * 180 / Math.PI)); dr(); };
    dr(); if (ph !== 'answer') return; this.txt('Linie ziehen, loslassen = fertig', PW / 2, PH - 20, 22, MUTC, 600);
    this.cv.onpointerdown = e => { drag = true; try { this.cv.setPointerCapture(e.pointerId); } catch {} set(e); }; this.cv.onpointermove = e => { if (drag) set(e); };
    this.cv.onpointerup = () => { if (!drag || fixed) return; drag = false; fixed = true; ans({ a }); };
    this.reveal2 = r => { if (this.task.k === 'angle' && r.reveal) dr(r.reveal.tg); };
  },
  tempo(t, ph) {
    if (ph === 'show') { this.txt('Takt – hör gut zu', PW / 2, PH / 2, 30, MUTC, 700); return; }
    const c = this.c, iv = t.iv, taps = [], t0 = performance.now() + 500; let bt = 0, sent = false;
    let actx = null; try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
    const click = () => { if (!actx) return; const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 1200; g.gain.value = .25; g.gain.exponentialRampToValueAtTime(.001, actx.currentTime + .08); o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .09); };
    for (let k = 0; k < 4; k++) setTimeout(() => { bt = performance.now(); click(); }, 500 + k * iv);
    $('#pin').innerHTML = '<button class="go wide tapb" id="ptap">TIPPEN</button>';
    this.anim = now => { this.bg(); const fl = Math.max(0, 1 - (now - bt) / 160); c.fillStyle = `rgba(255,122,61,${.12 + fl * .6})`; c.beginPath(); c.arc(PW / 2, PH * .48, 100 + fl * 24, 0, 7); c.fill();
      this.txt(now < t0 + 3.5 * iv ? 'Zuhören …' : 'Weiter im Takt – 8-mal tippen!', PW / 2, 80, 32);
      for (let k = 0; k < 8; k++) { c.fillStyle = k < taps.length ? BLU : 'rgba(29,39,51,.15)'; c.beginPath(); c.arc(PW / 2 - 175 + k * 50, PH - 40, 14, 0, 7); c.fill(); } };
    const tap = e => { e.preventDefault(); const now = performance.now(); if (sent || now < t0 + 3.5 * iv) return; taps.push(now); bt = now;
      if (taps.length === 8) { sent = true; let ji = 0; for (let k = 1; k < 8; k++) ji += Math.abs(taps[k] - taps[k - 1] - iv); ji /= 7; const off = taps.reduce((s, tp, k) => s + (tp - (t0 + (4 + k) * iv)), 0) / 8; ans({ ji, off, n: 8 }); } };
    $('#ptap').onpointerdown = tap; this.cv.onpointerdown = tap;
    setTimeout(() => { if (!sent && M && M.state.phase === 'answer' && this.task === t) { sent = true; ans({ ji: 999, off: 250, n: taps.length }); } }, 500 + 12 * iv + 2600);
  },
  split(t, ph) {
    const c = this.c, x1 = t.x1, x2 = t.x1 + t.len, y = PH * .58; let x = (x1 + x2) / 2, drag = false, fixed = ph !== 'answer';
    const dr = tx => { this.bg(); this.txt(`${t.f} %`, PW / 2, 110, 72); this.txt(`ab dem ${t.fromL ? 'linken' : 'rechten'} Ende`, PW / 2, 160, 26, MUTC, 600);
      c.strokeStyle = INK; c.lineWidth = 10; c.lineCap = 'round'; c.beginPath(); c.moveTo(x1, y); c.lineTo(x2, y); c.stroke();
      c.fillStyle = ORA; c.beginPath(); c.arc(t.fromL ? x1 : x2, y, 16, 0, 7); c.fill(); this.txt('Start', t.fromL ? x1 : x2, y + 52, 22, ORA, 700);
      if (tx != null) { c.fillStyle = ORA; c.fillRect(tx - 3, y - 46, 6, 92); }
      c.fillStyle = BLU; c.beginPath(); c.moveTo(x, y - 12); c.lineTo(x - 18, y - 46); c.lineTo(x + 18, y - 46); c.closePath(); c.fill(); c.fillRect(x - 3, y - 12, 6, 40); };
    const set = e => { if (fixed) return; x = Math.max(x1, Math.min(x2, this.lp(e)[0])); dr(); };
    dr(); if (ph !== 'answer') return;
    this.cv.onpointerdown = e => { drag = true; try { this.cv.setPointerCapture(e.pointerId); } catch {} set(e); }; this.cv.onpointermove = e => { if (drag) set(e); };
    this.cv.onpointerup = () => { if (!drag || fixed) return; drag = false; fixed = true; ans({ x }); };
    this.reveal2 = r => { if (this.task.k === 'split' && r.reveal) dr(r.reveal.tx); };
  },
  reveal(a, r) { if (this.reveal2) return this.reveal2(r); if (this.task && this.task.k === 'count' && r.reveal) { this.bg(); this.c.fillStyle = 'rgba(29,39,51,.35)'; r.reveal.pts.forEach(([x, y]) => { this.c.beginPath(); this.c.arc(x, y, 8, 0, 7); this.c.fill(); }); this.txt(String(r.reveal.n), PW / 2, PH / 2 + 30, 120); } },
};
