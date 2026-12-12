// Mehrspieler-Ansichten (Bombe weitergeben, Sumo-Ring). Der Server schickt den Zustand, die App zeigt ihn nur an.
let MX = { raf: 0, sendT: 0, last: null };

function multiView() {
  leaveLobby();
  view = 'game'; stopMulti();
  const pot = M.stake * M.players.length, duo = M.players.length === 2, op = M.players[1 - M.seat], variable = (cfg.games.find(g => g.id === M.game) || {}).variable;
  $('#app').innerHTML = head() + `<div class="mtop"><div><b>${esc(M.gameName)}</b><div class="mut small">${duo ? `gegen ${esc(op.name)}${op.bot ? ' · Demo-Bot' : ''}` : `${M.players.length} Spieler${M.players.some(p => p.bot) ? ' · ' + M.players.filter(p => p.bot).length + ' Demo-Bots' : ''}`}</div></div><div class="pot" style="margin:0">${variable ? 'Höchstens ' + eur(M.stake) : 'Pot ' + eur(pot)}</div></div>
    <div class="msg" id="msg"></div><div id="board"></div><br><button class="btn g" id="rs">Aufgeben</button>`;
  bindHead(); $('#rs').onclick = () => confirm('Wirklich aufgeben? Dein Einsatz ist dann weg.') && send({ t: 'resign' });
  gameLayout(); $('#board').classList.toggle('full', ['bomb', 'sumo', 'snakeio', 'holeio'].includes(M.game));
  if (M.game === 'bomb') bombSetup(); else if (M.game === 'sumo') sumoSetup(); else if (LIVE[M.game]) LIVE[M.game].setup();
  KB.attach(M.game);
  renderMulti();
}
function stopMulti() { cancelAnimationFrame(MX.raf); MX.raf = 0; KB.detach(); }
function renderMulti(ev) { if (!M || !$('#board')) return; if (M.game === 'bomb') bombRender(ev); else if (M.game === 'sumo') sumoRender(ev); else if (LIVE[M.game]) LIVE[M.game].render(ev); }

// ---------- Bombe weitergeben ----------
const SEATCOL = ['#3b8bff', '#ff6b7d', '#b48cff', '#ff9f4d', '#3ddc84', '#c9d6e3'];
function bombSetup() {
  const P = M.state.players, n = P.length;
  // Eigener Platz immer unten
  const pos = P.map((p, i) => { const k = (i - M.seat + n) % n, a = Math.PI / 2 + k * 2 * Math.PI / n; return [50 + Math.cos(a) * 38, 53 + Math.sin(a) * 33]; });
  M.pos = pos;
  $('#board').innerHTML = `<div class="bw"><div class="btab"></div>${P.map((p, i) => `<button class="bseat ${i === M.seat ? 'me' : ''}" data-i="${i}" style="left:${pos[i][0]}%;top:${pos[i][1]}%;--c:${SEATCOL[i % 6]}" disabled><span class="av">${esc(p.name[0])}</span><span class="nm">${i === M.seat ? 'Du' : esc(p.name)}</span><span class="lk"></span></button>`).join('')}
    <div class="bbomb" id="bb">💣</div><div class="bclk" id="bc"><small>Explodiert in</small><b id="bct">–</b></div></div>
    <p class="mut small" style="text-align:center">Der Timer ist nur 3 Sekunden sichtbar – danach zählst du im Kopf. Tipp auf einen Spieler, um die Bombe weiterzugeben (erst nach ${M.state.minHold} s Halten). Wer sie beim Knall hat, ist raus.</p>`;
  $('#board').querySelector('.bw').onclick = e => { const b = e.target.closest('.bseat'); if (b && !b.disabled) send({ t: 'move', data: { pass: +b.dataset.i } }); };
}
function bombRender(ev) {
  const s = M.state; if (!M.pos) return;
  const seats = document.querySelectorAll('.bseat');
  seats.forEach(b => { const i = +b.dataset.i, p = s.players[i]; b.classList.toggle('out', !p.in); b.classList.toggle('hold', s.holder === i);
    b.disabled = M.ended || s.holder !== M.seat || s.holdLeft > 0 || i === M.seat || !p.in || s.phase !== 'play';
    const lk = b.querySelector('.lk'); lk.style.setProperty('--v', s.holder === i ? s.holdLeft / s.minHold : 0); });
  const at = s.flyingTo >= 0 ? s.flyingTo : s.holder, bb = $('#bb');
  if (at >= 0) { bb.style.left = M.pos[at][0] + '%'; bb.style.top = M.pos[at][1] + '%'; bb.style.opacity = 1; } else if (s.phase !== 'play') bb.style.opacity = 0;
  bb.classList.toggle('mine', s.holder === M.seat);
  const bc = $('#bc'); bc.classList.toggle('hidden', s.timer == null); $('#bct').textContent = s.phase === 'play' ? (s.timer ?? '?') : '–';
  const msg = $('#msg');
  if (ev && ev.boom != null) { const v = ev.boom; msg.textContent = v === M.seat ? 'Bumm! Du hattest die Bombe.' : `Bumm! ${s.players[v].name} ist raus.`; if (navigator.vibrate) navigator.vibrate(v === M.seat ? 300 : 60); }
  else if (s.phase === 'play') msg.textContent = s.holder === M.seat ? (s.holdLeft > 0 ? 'Du hast die Bombe – kurz halten …' : 'Weg damit – tipp auf einen Spieler!') : s.timer == null ? 'Timer weg – zähl mit!' : `Runde ${s.round}`;
}

// ---------- Sumo-Ring ----------
function sumoSetup() {
  $('#board').innerHTML = `<div class="sw"><canvas id="scv"></canvas><div class="sbn" id="sbn"></div><div class="sjoy" id="sjoy"><i></i></div><div class="spush"><button id="spb">Schubsen</button><div class="sbar"><i id="sbar"></i></div></div></div>
    <p class="mut small" style="text-align:center">Joystick zum Laufen. Schubsen gedrückt halten = aufladen, loslassen = Stoß. Wer aus dem Ring fliegt, ist raus.</p>`;
  const J = $('#sjoy'), K = J.querySelector('i'); let jm = [0, 0];
  const setJ = e => { const r = J.getBoundingClientRect(), R = r.width / 2, dx = e.clientX - r.left - R, dy = e.clientY - r.top - R, l = Math.hypot(dx, dy), k = l > R * .8 ? R * .8 / l : 1; K.style.transform = `translate(${dx * k}px,${dy * k}px)`; jm = l > R * .12 ? [dx / l * Math.min(1, l / (R * .8)), dy / l * Math.min(1, l / (R * .8))] : [0, 0]; push(); };
  const push = () => { const now = performance.now(); if (now - MX.sendT < 70 && !(jm[0] === 0 && jm[1] === 0)) return; MX.sendT = now; send({ t: 'move', data: { mx: +jm[0].toFixed(2), my: +jm[1].toFixed(2) } }); };
  J.onpointerdown = e => { e.preventDefault(); try { J.setPointerCapture(e.pointerId); } catch {} J.classList.add('on'); setJ(e); };
  J.onpointermove = e => { if (J.classList.contains('on')) setJ(e); };
  J.onpointerup = J.onpointercancel = () => { J.classList.remove('on'); K.style.transform = ''; jm = [0, 0]; send({ t: 'move', data: { mx: 0, my: 0 } }); };
  const B = $('#spb'); let ch = false;
  B.onpointerdown = e => { e.preventDefault(); ch = true; send({ t: 'move', data: { charge: true } }); };
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => B.addEventListener(ev, () => { if (ch) { ch = false; send({ t: 'move', data: { charge: false } }); } }));
  const cv = $('#scv'), c = cv.getContext('2d');
  const loop = () => { MX.raf = requestAnimationFrame(loop); sumoDraw(cv, c); };
  loop();
}
function sumoRender(ev) {
  const s = M.state, me = s.E[M.seat], left = s.E.filter(e => e[3]).length;
  const bn = $('#sbn'); if (bn) bn.innerHTML = `<span>Noch ${left} von ${s.E.length}</span><span class="${s.shrinkIn < 3 ? 'hot' : ''}">${!s.started ? 'Gleich geht’s los' : s.R > s.rmin + 1 ? 'Ring schrumpft in ' + Math.ceil(s.shrinkIn) + ' s' : 'Kleinster Ring'}</span>`;
  const bar = $('#sbar'); if (bar && me) { bar.style.width = (me[5] > 0 ? (1 - me[5] / 1.1) * 100 : me[4] > 0 ? me[4] * 100 : 100) + '%'; bar.classList.toggle('cd', me[5] > 0); }
  if (ev && ev.includes && ev.includes('out')) { const o = s.out[s.out.length - 1]; if (o) $('#msg').textContent = o.who === M.seat ? 'Du bist rausgeflogen!' : `${s.names[o.who]} fliegt raus${o.by === M.seat ? ' – von dir!' : ''}`; }
  if (ev && ev.includes && ev.includes('hit') && navigator.vibrate) navigator.vibrate(20);
}
function sumoDraw(cv, c) {
  if (!M || !M.state || M.game !== 'sumo') return;
  const r = cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1); if (cv.width !== Math.round(r.width * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
  const W = cv.width, H = cv.height, s = M.state, p = M.prev || s;
  // Weich zwischen den letzten beiden Server-Ständen überblenden
  const k = Math.min(1, (performance.now() - (M.at || 0)) / Math.max(30, (M.at || 0) - (M.prevAt || 0) || 66));
  const lerp = (a, b) => a + (b - a) * k;
  MX.zr = (MX.zr || s.r0) + ((s.R) - (MX.zr || s.r0)) * .05;
  const sc = Math.min(W, H) / (MX.zr * 2 + 90), TAU = Math.PI * 2, BR = s.br;
  c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#2a1f17'; c.fillRect(0, 0, W, H); c.setTransform(sc, 0, 0, sc, W / 2, H / 2);
  c.fillStyle = '#a9824f'; c.strokeStyle = '#7d5c33'; c.lineWidth = 6; c.beginPath(); c.roundRect(-s.r0 - 34, -s.r0 - 34, s.r0 * 2 + 68, s.r0 * 2 + 68, 14); c.fill(); c.stroke();
  const R = lerp(p.R, s.R); c.fillStyle = '#d6b47c'; c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fill();
  c.lineWidth = 14; c.strokeStyle = '#d8c493'; c.beginPath(); c.arc(0, 0, R, 0, TAU); c.stroke(); c.setLineDash([3, 24]); c.strokeStyle = '#9a8656'; c.stroke(); c.setLineDash([]);
  if (s.started && s.R > s.rmin + 1 && s.shrinkIn < 4) { c.strokeStyle = 'rgba(224,67,90,.7)'; c.lineWidth = 3; c.setLineDash([10, 8]); c.beginPath(); c.arc(0, 0, Math.max(s.rmin, s.R * .84), 0, TAU); c.stroke(); c.setLineDash([]); }
  c.fillStyle = 'rgba(255,255,255,.85)'; c.fillRect(-30, -12, 24, 5); c.fillRect(6, 8, 24, 5);
  const order = s.E.map((e, i) => i).sort((a, b) => s.E[a][3] - s.E[b][3] || s.E[a][1] - s.E[b][1]);
  for (const i of order) {
    const e = s.E[i], q = p.E[i] || e, x = lerp(q[0], e[0]), y = lerp(q[1], e[1]), f = e[2], inR = e[3];
    c.save(); c.translate(x, y); c.globalAlpha = inR ? 1 : .4; if (!inR) c.scale(.7, .7);
    c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.ellipse(4, 7, BR + 3, BR + 1, 0, 0, TAU); c.fill();
    c.rotate(f); c.fillStyle = '#e8b892'; c.beginPath(); c.arc(BR * .55, -BR * .85, 8, 0, TAU); c.arc(BR * .55, BR * .85, 8, 0, TAU); c.fill();
    c.beginPath(); c.arc(0, 0, BR, 0, TAU); c.fill(); c.lineWidth = 7; c.strokeStyle = SEATCOL[i % 6]; c.stroke();
    c.fillStyle = '#f1c6a3'; c.beginPath(); c.arc(BR * .45, 0, 9, 0, TAU); c.fill(); c.fillStyle = '#2a1f17'; c.beginPath(); c.arc(BR * .35, 0, 4, 0, TAU); c.fill();
    c.restore(); c.globalAlpha = 1;
    if (e[4] > 0 && inR) { c.strokeStyle = '#ffc54d'; c.lineWidth = 3; c.beginPath(); c.arc(x, y, BR + 8, -Math.PI / 2, -Math.PI / 2 + TAU * e[4]); c.stroke(); }
    if (i === M.seat && inR) { c.strokeStyle = 'rgba(78,162,255,.9)'; c.lineWidth = 2.5; c.beginPath(); c.arc(x, y, BR + 14, 0, TAU); c.stroke(); }
    c.font = '800 13px system-ui'; c.textAlign = 'center'; c.lineWidth = 4; c.strokeStyle = 'rgba(0,0,0,.45)'; const nm = i === M.seat ? 'Du' : s.names[i]; c.strokeText(nm, x, y + BR + 18); c.fillStyle = '#fff'; c.fillText(nm, x, y + BR + 18);
  }
}
