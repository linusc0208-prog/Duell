// Spieler-App: Anmeldung, Guthaben (Testgeld), Matchmaking und die drei Online-Spiele.
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = c => (c < 0 ? '−' : '') + (Math.abs(c) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const OFFLINE = [['snakeio','Schlangen-Arena','🐍'],['holeio','Loch-Arena','🕳️'],['dare','Trau dich','⚖️'],['foo','Wer nimmt den Pot?','💰'],['nerve','Nerven-Crash','📈'],['chaos','Chaos-Duell','🌀'],['percept','Bauchgefühl','🎯'],['stop','Stoppuhr-Duell','⏱️'],['mines','Minen-Duell','💥'],['ships2','Schiffe versenken','🚢'],['rps2','Schere-Stein-Papier','✂️'],['vault','Tresor-Code','🔐'],['circle','Perfekter Kreis','⭕'],['hue','Farbgedächtnis','🎨'],['half','Genau die Mitte','📏'],['dots','Käsekästchen','🔲'],['est','Schätz-Duell','🤔']];
const ICON = { connect4: '🔴', ttt: '✖️', word: '🔤', bomb: '💣', sumo: '🤼' };
let token = localStorage.getItem('tok') || '', me = null, balance = 0, cfg = null, ws = null, view = 'lobby', sel = { game: null, stake: null }, M = null, clock = null;

const toast = (m, err) => { const t = $('#toast'); t.textContent = m; t.className = 'toast on' + (err ? ' err' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => t.className = 'toast', 2800); };
async function api(p, body) {
  const r = await fetch(p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && token) { logout(); throw new Error('Bitte neu anmelden'); }
  if (!r.ok) throw new Error(j.error || 'Fehler'); return j;
}
const head = () => `<header><div class="logo">⚔</div><div class="t">Duell</div>${me ? `<div class="bal"><b id="balv">${eur(balance)}</b><button id="dep">+</button></div><button class="ib" id="acc" title="Konto">👤</button>` : ''}</header><div class="test">Prototyp mit Testgeld – es fließt kein echtes Geld</div>`;
const bindHead = () => { if ($('#dep')) $('#dep').onclick = depositView; if ($('#acc')) $('#acc').onclick = accountView; if ($('.logo')) $('.logo').onclick = () => M ? null : lobby(); };
const setBal = b => { balance = b; if ($('#balv')) $('#balv').textContent = eur(b); };

// ---------- Anmeldung ----------
function authView(mode = 'login') {
  $('#app').innerHTML = head() + `<div class="card"><div class="tabs"><button class="${mode === 'login' ? 'on' : ''}" data-m="login">Anmelden</button><button class="${mode === 'reg' ? 'on' : ''}" data-m="reg">Registrieren</button></div>
    <form id="af">
      <input type="text" id="un" placeholder="Name" autocomplete="username" required>
      <input type="password" id="pw" placeholder="Passwort (mind. 8 Zeichen)" autocomplete="${mode === 'reg' ? 'new-password' : 'current-password'}" required>
      ${mode === 'reg' ? `<div class="small mut">Geburtsdatum</div><input type="date" id="bd" required max="${new Date().toISOString().slice(0, 10)}">
      <label class="ck"><input type="checkbox" id="c18"> Ich bin mindestens 18 Jahre alt und spiele mit eigenem Geld. Vor der ersten Auszahlung wird meine Identität geprüft.</label>` : ''}
      <button class="btn">${mode === 'reg' ? 'Konto erstellen' : 'Anmelden'}</button></form></div>`;
  document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => authView(b.dataset.m));
  $('#af').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = mode === 'reg' ? await api('/api/register', { username: $('#un').value, password: $('#pw').value, birthdate: $('#bd').value, confirm18: $('#c18').checked })
        : await api('/api/login', { username: $('#un').value, password: $('#pw').value });
      token = r.token; localStorage.setItem('tok', token); boot();
    } catch (er) { toast(er.message, true); }
  };
}
function logout() { token = ''; localStorage.removeItem('tok'); me = null; if (ws) ws.close(); ws = null; authView(); }

// ---------- Verbindung ----------
function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token }));
  ws.onmessage = e => onMsg(JSON.parse(e.data));
  ws.onclose = ev => { if (!token) return; if (ev.code === 4001) { toast('Konto gesperrt', true); return logout(); } setTimeout(() => token && connect(), 1500); };
}
const send = m => ws && ws.readyState === 1 ? ws.send(JSON.stringify(m)) : toast('Keine Verbindung – verbinde neu …', true);

function onMsg(m) {
  if (m.t === 'hello') { me = m.user; setBal(m.balance); }
  else if (m.t === 'balance') setBal(m.balance);
  else if (m.t === 'queued') { if (view === 'wait' && m.multi) waitInfo(m); else waitView(m); }
  else if (m.t === 'queue_timeout' || m.t === 'left') { toast(m.msg || 'Suche beendet'); lobby(); }
  else if (m.t === 'match') { M = { ...m, deadline: null }; setBal(m.balance); if (!m.resumed) toast(m.multi ? `${m.players.length} Spieler – los geht’s!` : 'Gegner gefunden: ' + m.opponent.name); m.multi ? multiView() : (gameView(), tickReset()); }
  else if (m.t === 'state') { if (!M) return; if (M.multi) { M.prev = M.state; M.prevAt = M.at || performance.now(); M.state = m.state; M.at = performance.now(); return renderMulti(m.ev); } if (M.game === 'word' && m.state.rows.length > M.state.rows.length) wcur = ''; M.state = m.state; renderGame(); tickReset(); }
  else if (m.t === 'move_error') { if (m.soft) { const r = document.querySelector('.wr.cur'); if (r) { r.classList.remove('shake'); void r.offsetWidth; r.classList.add('shake'); } } toast(m.msg, true); }
  else if (m.t === 'end') { if (!M) return; M.state = m.state; M.ended = true; if (M.multi) { stopMulti(); renderMulti(); } else renderGame(); clearInterval(clock); setBal(m.balance); endView(m); }
  else if (m.t === 'info') toast(m.msg);
  else if (m.t === 'error') { toast(m.msg, true); if (m.code === 'auth') logout(); else if (view === 'wait') lobby(); }
}

// ---------- Lobby ----------
async function boot() {
  try { cfg = await api('/api/config'); const r = await api('/api/me'); me = r.user; setBal(r.balance); } catch (e) { return authView(); }
  if (!ws) connect(); lobby();
}
function lobby() {
  view = 'lobby'; M = null; clearInterval(clock);
  sel.game = sel.game && cfg.games.some(g => g.id === sel.game) ? sel.game : cfg.games[0]?.id; sel.stake = sel.stake || cfg.stakes[1] || cfg.stakes[0];
  const blocked = me.status !== 'active';
  $('#app').innerHTML = head() + `<div class="card"><h1>Hallo ${esc(me.username)}</h1><div class="mut small">Wähl ein Spiel und deinen Einsatz. Du spielst gegen einen echten Gegner – wer gewinnt, bekommt den Pot.</div></div>
    ${cfg.maintenance ? '<div class="card" style="border-color:#6b2633">Wartungsmodus – gerade starten keine neuen Duelle.</div>' : ''}
    ${blocked ? `<div class="card" style="border-color:#6b2633">${me.status === 'self_excluded' ? 'Deine Selbstsperre ist aktiv.' : 'Dein Konto ist gesperrt.'}</div>` : ''}
    <div class="card"><div class="games">${cfg.games.map(g => `<div class="gm ${g.id === sel.game ? 'on' : ''}" data-g="${g.id}"><span class="ic">${ICON[g.id] || '🎮'}</span>${esc(g.name)}</div>`).join('')}</div>
      <div class="stakes">${cfg.stakes.map(s => `<button class="${s === sel.stake ? 'on' : ''}" data-s="${s}">${eur(s).replace(',00', '')}</button>`).join('')}</div>
      <div class="info"><span>Einsatz pro Spieler ${eur(sel.stake)}</span><span>${(cfg.games.find(g => g.id === sel.game) || {}).multi ? `bis ${(cfg.games.find(g => g.id === sel.game) || {}).max} Spieler · Pot bis ${eur(sel.stake * (cfg.games.find(g => g.id === sel.game) || {}).max)}` : 'Pot ' + eur(sel.stake * 2)}</span></div>
      <button class="btn" id="go" ${balance < sel.stake || blocked || cfg.maintenance ? 'disabled' : ''}>${balance < sel.stake ? 'Zu wenig Guthaben – erst einzahlen' : 'Gegner suchen'}</button></div>
    <div class="card"><h2 style="margin-top:0">Offline üben</h2><div class="mut small">Diese Spiele gibt es noch nicht online. Du spielst sie gegen den Computer, mit Spielgeld – das zählt nicht für dein Konto.</div>
      <div class="games off">${OFFLINE.map(([id, n, ic]) => `<a class="gm" href="/ueben.html#g=${id}"><span class="ic">${ic}</span>${n}<span class="offl">Offline</span></a>`).join('')}</div></div>`;

  bindHead();
  document.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { sel.game = b.dataset.g; lobby(); });
  document.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { sel.stake = +b.dataset.s; lobby(); });
  $('#go').onclick = () => send({ t: 'queue', game: sel.game, stake: sel.stake });
}
function waitView(m) {
  view = 'wait'; const t0 = Date.now(), g = cfg.games.find(x => x.id === sel.game);
  $('#app').innerHTML = head() + `<div class="card" style="text-align:center"><div class="spin"></div><h1>${g?.multi ? 'Suche Mitspieler …' : 'Suche Gegner …'}</h1><div class="mut">${esc(g?.name)} · ${eur(sel.stake)} Einsatz</div><div id="wi" style="margin-top:8px;font-weight:700"></div><div class="mut small" id="wt">0 s</div><br><button class="btn g" id="cx">Abbrechen</button></div>`;
  if (m && m.multi) waitInfo(m);
  bindHead(); $('#cx').onclick = () => send({ t: 'leave' });
  clearInterval(clock); clock = setInterval(() => { if (view !== 'wait') return clearInterval(clock); $('#wt').textContent = Math.round((Date.now() - t0) / 1000) + ' s'; }, 500);
}

function waitInfo(m) { const w = $('#wi'); if (!w) return; w.innerHTML = `${m.waiting} von ${m.max} Spielern da` + (m.fillIn != null ? `<div class="mut small">Demo: freie Plätze werden in ${m.fillIn} s mit Bots aufgefüllt</div>` : `<div class="mut small">Start ab ${m.min} Spielern</div>`); }

// ---------- Duell ----------
function gameView() {
  view = 'game';
  $('#app').innerHTML = head() + `<div class="vs"><div class="pl me" id="plm"><b>${esc(me.username)}</b><small>Du</small></div><div class="clock" id="clk">–</div><div class="pl op" id="plo"><b>${esc(M.opponent.name)}</b><small>Elo ${M.opponent.elo}</small></div></div>
    <div class="pot">Pot ${eur(M.stake * 2)}</div><div class="msg" id="msg"></div><div id="board"></div><br><button class="btn g" id="rs">Aufgeben</button>`;
  bindHead(); $('#rs').onclick = () => confirm('Wirklich aufgeben? Dein Einsatz geht an den Gegner.') && send({ t: 'resign' });
  renderGame();
}
function tickReset() {
  clearInterval(clock); if (!M || M.ended) return;
  const t0 = Date.now(), total = M.game === 'word' ? (M.state.leftMs || 0) / 1000 : M.turnSeconds;
  const run = () => { const left = Math.max(0, total - (Date.now() - t0) / 1000), c = $('#clk'); if (!c) return; c.textContent = Math.ceil(left); c.classList.toggle('hot', left < 6); };
  run(); clock = setInterval(run, 250);
}
function renderGame() {
  const s = M.state, my = M.seat, B = $('#board'); if (!B) return;
  const myTurn = s.turn === my;
  if (M.game !== 'word') { $('#plm').classList.toggle('turn', myTurn && !M.ended); $('#plo').classList.toggle('turn', !myTurn && !M.ended); $('#msg').textContent = M.ended ? '' : myTurn ? 'Du bist dran' : 'Gegner ist dran …'; }
  if (M.game === 'connect4') {
    B.innerHTML = `<div class="c4 ${my === 2 ? 'flip' : ''}">${s.board.map((v, i) => `<div data-c="${i % 7}" class="${v ? 'p' + v : ''} ${s.last === i ? 'last' : ''} ${s.line && s.line.includes(i) ? 'win' : ''}"></div>`).join('')}</div>`;
    B.firstChild.onclick = e => { const c = e.target.dataset.c; if (c != null && myTurn && !M.ended) send({ t: 'move', data: { col: +c } }); };
  } else if (M.game === 'ttt') {
    B.innerHTML = `<div class="ttt">${s.board.map((v, i) => `<div data-i="${i}" class="${v ? (v === my ? 'me' : 'op') : ''} ${s.fade.includes(i) && v ? 'fade' : ''} ${s.line && s.line.includes(i) ? 'win' : ''}">${v === 1 ? '✕' : v === 2 ? '◯' : ''}</div>`).join('')}</div><p class="mut small" style="text-align:center">Jeder hat höchstens 3 Zeichen. Das blasse Zeichen verschwindet beim nächsten Zug seines Besitzers.</p>`;
    B.firstChild.onclick = e => { const i = e.target.dataset.i; if (i != null && myTurn && !M.ended) send({ t: 'move', data: { cell: +i } }); };
  } else if (M.game === 'word') renderWord(B, s);
}
let wcur = '';
function renderWord(B, s) {
  $('#msg').textContent = M.ended ? (s.word ? 'Das Wort war: ' + s.word : '') : s.done ? 'Fertig – warte auf den Gegner …' : s.opp.solved ? 'Der Gegner hat es gelöst! Schaffst du es in weniger Versuchen?' : `Noch ${s.max - s.rows.length} Versuche`;
  $('#plo').innerHTML = `<b>${esc(M.opponent.name)}</b><div class="opw">${s.opp.colors.map(r => `<div>${r.map(c => `<i class="${c}"></i>`).join('')}</div>`).join('') || '<small>rät noch …</small>'}</div>`;
  const rows = [];
  for (let r = 0; r < s.max; r++) {
    const row = s.rows[r], cur = r === s.rows.length && !s.done;
    rows.push(`<div class="wr ${cur ? 'cur' : ''}">${[0, 1, 2, 3, 4].map(i => row ? `<div class="wc ${row.res[i]}">${row.g[i]}</div>` : `<div class="wc ${cur && wcur[i] ? 'f' : ''}">${cur ? (wcur[i] || '') : ''}</div>`).join('')}</div>`);
  }
  const kc = {}; const rk = { n: 1, y: 2, g: 3 };
  for (const r of s.rows) r.g.split('').forEach((ch, i) => { if (!kc[ch] || rk[r.res[i]] > rk[kc[ch]]) kc[ch] = r.res[i]; });
  B.innerHTML = `<div class="wg">${rows.join('')}</div><div class="kb">${['QWERTZUIOP', 'ASDFGHJKL', 'YXCVBNM'].map((r, i) => `<div class="kr">${i === 2 ? '<button class="k w" data-k="OK">OK</button>' : ''}${[...r].map(c => `<button class="k ${kc[c] || ''}" data-k="${c}">${c}</button>`).join('')}${i === 2 ? '<button class="k w" data-k="DEL">⌫</button>' : ''}</div>`).join('')}</div>`;
  B.querySelector('.kb').onclick = e => { const k = e.target.dataset.k; if (k) wkey(k); };
}
function wkey(k) {
  if (!M || M.game !== 'word' || M.ended || M.state.done) return;
  if (k === 'DEL') wcur = wcur.slice(0, -1); else if (k === 'OK') { if (wcur.length === 5) { send({ t: 'move', data: { guess: wcur } }); } else toast('5 Buchstaben', true); return; } else if (wcur.length < 5) wcur += k;
  renderWord($('#board'), M.state);
}
document.addEventListener('keydown', e => { if (view !== 'game' || !M || M.game !== 'word') return; if (e.key === 'Enter') wkey('OK'); else if (e.key === 'Backspace') wkey('DEL'); else if (/^[a-z]$/i.test(e.key)) wkey(e.key.toUpperCase()); });

function endView(m) {
  const T = { win: ['🏆', 'Gewonnen!'], lose: ['😕', 'Verloren'], draw: ['🤝', 'Unentschieden'], aborted: ['↩️', 'Abgebrochen'] }[m.result];
  const o = document.createElement('div'); o.className = 'ov';
  o.innerHTML = `<div class="res"><div style="font-size:44px">${T[0]}</div><div class="big">${T[1]}</div><div class="mut small">${esc(m.reason || '')}</div>
    <div class="net ${m.net > 0 ? 'pos' : m.net < 0 ? 'neg' : ''}">${m.net > 0 ? '+' : ''}${eur(m.net)}</div><div class="mut small">Guthaben ${eur(m.balance)}</div>
    <button class="btn" id="again">Nochmal (${eur(M.stake)})</button><button class="btn g" id="tolobby">Zur Lobby</button></div>`;
  document.body.appendChild(o);
  const close = () => { o.remove(); wcur = ''; };
  $('#again').onclick = () => { close(); sel.game = M.game; sel.stake = M.stake; M = null; send({ t: 'queue', game: sel.game, stake: sel.stake }); };
  $('#tolobby').onclick = () => { close(); lobby(); };
}

// ---------- Konto ----------
function depositView() {
  if (M) return;
  view = 'dep';
  $('#app').innerHTML = head() + `<div class="card"><h1>Einzahlen</h1><div class="mut small">Testmodus: Das Geld ist nicht echt. Beträge, die auf ,13 enden, werden zum Testen absichtlich abgelehnt.</div>
    <div class="amts">${[10, 20, 50].map(a => `<button data-a="${a * 100}">${a} €</button>`).join('')}</div>
    <input type="number" id="amt" placeholder="Anderer Betrag in €" min="${cfg.min_deposit / 100}" max="${cfg.max_deposit / 100}" step="0.01"><button class="btn" id="dgo">Einzahlen</button><br><button class="btn g" id="back">Zurück</button></div>`;
  bindHead();
  const pay = async c => { try { const r = await api('/api/deposit', { amount: c }); setBal(r.balance); toast(eur(c) + ' eingezahlt'); lobby(); } catch (e) { toast(e.message, true); } };
  document.querySelectorAll('[data-a]').forEach(b => b.onclick = () => pay(+b.dataset.a));
  $('#dgo').onclick = () => pay(Math.round(parseFloat(String($('#amt').value).replace(',', '.')) * 100));
  $('#back').onclick = lobby;
}
async function accountView() {
  if (M) return;
  view = 'acc'; let h; try { h = await api('/api/history'); const r = await api('/api/me'); me = r.user; setBal(r.balance); } catch (e) { return toast(e.message, true); }
  const OUT = { win: ['Gewonnen', 'pos'], lose: ['Verloren', 'neg'], draw: ['Unentschieden', ''], aborted: ['Abgebrochen', ''] };
  const name = g => cfg.games.find(x => x.id === g)?.name || g;
  $('#app').innerHTML = head() + `<div class="card"><h1>${esc(me.username)}</h1><div class="mut small">Elo ${me.elo} · Identität: ${{ self_declared: 'selbst angegeben (für Auszahlungen noch zu prüfen)', verified: 'geprüft', unverified: 'ungeprüft', rejected: 'abgelehnt' }[me.age_status]}</div>
    <h2>Deine Bilanz</h2><table><tr><td>Eingezahlt</td><td class="r">${eur(h.totals.deposits)}</td></tr><tr><td>Ausgezahlt</td><td class="r">${eur(-h.totals.withdrawals)}</td></tr><tr><td>Ergebnis aus Duellen</td><td class="r ${h.totals.games >= 0 ? 'pos' : 'neg'}">${h.totals.games > 0 ? '+' : ''}${eur(h.totals.games)}</td></tr></table>
    <h2>Auszahlen</h2><input type="number" id="wamt" placeholder="Betrag in €" step="0.01"><button class="btn g" id="wgo">Auszahlung beantragen</button>
    <h2>Einzahlungslimit pro Monat</h2><input type="number" id="lim" placeholder="kein Limit" value="${me.deposit_limit_month != null ? me.deposit_limit_month / 100 : ''}"><button class="btn g" id="lgo">Limit speichern</button>
    <h2>Pause machen</h2><div class="mut small">Sperrt dein Konto für die gewählte Zeit. Das lässt sich nicht vorzeitig aufheben.</div><div class="amts">${[[1, '24 h'], [7, '7 Tage'], [30, '30 Tage']].map(([d, n]) => `<button data-x="${d}">${n}</button>`).join('')}</div>
    <h2>Letzte Duelle</h2><table>${h.matches.map(m => `<tr><td>${esc(name(m.game))}<div class="mut small">gegen ${esc(m.opponent)}</div></td><td class="${OUT[m.outcome][1]}">${OUT[m.outcome][0]}</td><td class="r ${m.net > 0 ? 'pos' : m.net < 0 ? 'neg' : ''}">${m.net > 0 ? '+' : ''}${eur(m.net)}</td></tr>`).join('') || '<tr><td class="mut">Noch keine Duelle</td></tr>'}</table>
    <h2>Zahlungen</h2><table>${h.payments.map(p => `<tr><td>${p.kind === 'deposit' ? 'Einzahlung' : 'Auszahlung'}</td><td class="mut small">${{ pending: 'in Prüfung', succeeded: 'erfolgreich', failed: 'fehlgeschlagen', approved: 'ausgezahlt', rejected: 'abgelehnt' }[p.status]}</td><td class="r">${eur(p.amount)}</td></tr>`).join('') || '<tr><td class="mut">Keine</td></tr>'}</table>
    <br><button class="btn g" id="back">Zurück</button><br><button class="btn d" id="lo">Abmelden</button></div>`;
  bindHead(); $('#back').onclick = lobby; $('#lo').onclick = async () => { try { await api('/api/logout', {}); } catch {} logout(); };
  $('#wgo').onclick = async () => { try { const c = Math.round(parseFloat(String($('#wamt').value).replace(',', '.')) * 100); const r = await api('/api/withdraw', { amount: c }); setBal(r.balance); toast('Auszahlung beantragt – wird geprüft'); accountView(); } catch (e) { toast(e.message, true); } };
  $('#lgo').onclick = async () => { try { const v = $('#lim').value; await api('/api/limits', { deposit_limit_month: v === '' ? null : Math.round(parseFloat(v) * 100) }); toast('Limit gespeichert'); } catch (e) { toast(e.message, true); } };
  document.querySelectorAll('[data-x]').forEach(b => b.onclick = async () => { if (!confirm(`Konto wirklich für ${b.textContent} sperren?`)) return; try { await api('/api/self-exclude', { days: +b.dataset.x }); toast('Pause aktiv'); me.status = 'self_excluded'; lobby(); } catch (e) { toast(e.message, true); } });
}

token ? boot() : (async () => { cfg = await api('/api/config').catch(() => null); authView(); })();
