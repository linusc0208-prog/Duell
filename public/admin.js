// Admin-Ansicht – reines JavaScript, keine Abhängigkeiten.
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = c => (c < 0 ? '−' : '') + (Math.abs(c) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const signed = c => `<span class="${c > 0 ? 'pos' : c < 0 ? 'neg' : 'mut'}">${c > 0 ? '+' : ''}${eur(c)}</span>`;
const D = s => new Date(/T.*(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : String(s).replace(' ', 'T') + 'Z');
const dt = s => s ? D(s).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';
const GAME = { connect4: 'Vier gewinnt', ttt: 'Tic-Tac-Toe', word: 'Wort-Duell', bomb: 'Bombe weitergeben', sumo: 'Sumo-Ring' };
const RES = { p1: 'Spieler 1', p2: 'Spieler 2', draw: 'Unentschieden', aborted: 'Abgebrochen' };
const AGE = { unverified: ['Ungeprüft', 'bad'], self_declared: ['Selbst angegeben', 'warn'], verified: ['Geprüft', 'ok'], rejected: ['Abgelehnt', 'bad'] };
const STATUS = { active: ['Aktiv', 'ok'], blocked: ['Gesperrt', 'bad'], self_excluded: ['Selbstsperre', 'warn'] };
const SEV = { hoch: 'bad', mittel: 'warn', niedrig: '' };
const pill = ([t, c]) => `<span class="pill ${c || ''}">${esc(t)}</span>`;

let token = sessionStorage.getItem('adm') || '', page = 'overview', timer = null, counts = {};
const toast = (m, err) => { const t = $('#toast'); t.textContent = m; t.className = 'toast on' + (err ? ' err' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => t.className = 'toast', 2600); };
async function api(path, body) {
  const r = await fetch('/api/admin' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { token = ''; sessionStorage.removeItem('adm'); loginView(); throw new Error('Bitte neu anmelden'); }
  if (!r.ok) throw new Error(j.error || 'Fehler');
  return j;
}
const act = async (fn, msg) => { try { await fn(); if (msg) toast(msg); } catch (e) { toast(e.message, true); } };

// ---------- Anmeldung ----------
function loginView() {
  clearInterval(timer);
  $('#root').innerHTML = `<form class="login" id="lf"><div class="brand"><i>⚔</i><div>Duell<small>Admin-Bereich</small></div></div>
    <input type="password" id="pw" placeholder="Admin-Passwort" autocomplete="current-password" autofocus><button class="btn p" style="width:100%">Anmelden</button></form>`;
  $('#lf').onsubmit = async e => { e.preventDefault(); try { const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $('#pw').value }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); token = j.token; sessionStorage.setItem('adm', token); shell(); } catch (er) { toast(er.message, true); } };
}

// ---------- Rahmen ----------
const PAGES = [['overview', 'Übersicht'], ['matches', 'Duelle'], ['users', 'Spieler'], ['payments', 'Auszahlungen'], ['flags', 'Meldungen'], ['ledger', 'Buchungen'], ['settings', 'Einstellungen'], ['log', 'Protokoll']];
function shell() {
  $('#root').innerHTML = `<div class="app"><nav id="nav"><div class="brand"><i>⚔</i><div>Duell<small>Admin · Testgeld</small></div></div>${PAGES.map(([k, n]) => `<button data-p="${k}">${n}<span id="c-${k}"></span></button>`).join('')}<div class="foot"><a id="out">Abmelden</a></div></nav><main id="main"></main></div>`;
  $('#nav').onclick = e => { const b = e.target.closest('button'); if (b) go(b.dataset.p); };
  $('#out').onclick = () => { token = ''; sessionStorage.removeItem('adm'); loginView(); };
  go(location.hash.slice(1) || 'overview');
}
function go(p) {
  page = PAGES.some(x => x[0] === p) ? p : 'overview'; location.hash = page;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.p === page));
  clearInterval(timer); closeDrawer(); VIEWS[page]();
  if (page === 'overview') timer = setInterval(() => VIEWS.overview(true), 5000);
}
function setCounts(k) {
  const w = k.withdrawals_pending.n, f = k.flags_open.n;
  $('#c-payments').innerHTML = w ? `<span class="cnt w">${w}</span>` : '';
  $('#c-flags').innerHTML = f ? `<span class="cnt ${k.flags_open.hi ? '' : 'w'}">${f}</span>` : '';
}
const drawer = html => { $('#drawer').innerHTML = `<button class="x" onclick="closeDrawer()">×</button>` + html; $('#drawer').classList.add('on'); $('#shade').classList.add('on'); $('#drawer').scrollTop = 0; };
function closeDrawer() { $('#drawer').classList.remove('on'); $('#shade').classList.remove('on'); }
$('#shade').onclick = closeDrawer;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });

const table = (cols, rows, onclick) => rows.length ? `<div class="tw"><table><thead><tr>${cols.map(c => `<th class="${c.num ? 'num' : ''}">${c.h}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr class="${onclick ? 'click' : ''}" ${onclick ? `data-i="${i}"` : ''}>${cols.map(c => `<td class="${c.num ? 'num' : ''}">${c.f(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">Keine Einträge</div>';
const bindRows = (sel, rows, fn) => { const el = $(sel); if (el) el.onclick = e => { const tr = e.target.closest('tr[data-i]'); if (tr && !e.target.closest('button,a')) fn(rows[+tr.dataset.i]); }; };

// ---------- Seiten ----------
const VIEWS = {
  async overview(silent) {
    let o; try { o = await api('/overview'); } catch (e) { return toast(e.message, true); }
    const k = o.kpi; setCounts(k); if (page !== 'overview') return;
    const maxF = Math.max(1, ...o.days.map(d => d.fees));
    $('#main').innerHTML = `<h1>Übersicht</h1><div class="sub">Aktualisiert sich alle 5 Sekunden · ${o.settings.maintenance ? '<span class="pill bad">Wartungsmodus an</span>' : '<span class="pill ok">Duelle laufen</span>'} · Gebühr ${o.settings.fee_pct} %</div>
      <div class="kpis">
        <div class="kpi"><small>Duelle heute</small><b>${k.matches_today}</b><em>${eur(k.volume_today)} Einsatz-Volumen</em></div>
        <div class="kpi"><small>Gebühren heute</small><b>${eur(k.fees_today)}</b><em>gesamt ${eur(k.fees_total)}</em></div>
        <div class="kpi"><small>Online / in Duellen</small><b>${o.live.online} / ${o.live.live.length * 2}</b><em>${o.live.queues.reduce((s, q) => s + q.waiting.length, 0)} warten · Server-Last ${o.live.load || 0} %${(o.live.load || 0) > 8 ? ' – für Render Free zu viel' : ''}</em></div>
        <div class="kpi"><small>Spieler</small><b>${k.users}</b><em>+${k.users_today} heute</em></div>
        <div class="kpi"><small>Guthaben aller Spieler</small><b>${eur(k.player_funds)}</b><em>${eur(k.escrow)} in Treuhand</em></div>
        <div class="kpi ${k.withdrawals_pending.n ? 'warn' : ''}"><small>Offene Auszahlungen</small><b>${k.withdrawals_pending.n}</b><em>${eur(k.withdrawals_pending.s)}</em></div>
        <div class="kpi ${k.flags_open.hi ? 'bad' : k.flags_open.n ? 'warn' : ''}"><small>Offene Meldungen</small><b>${k.flags_open.n}</b><em>${k.flags_open.hi || 0} mit hoher Priorität</em></div>
        <div class="kpi"><small>Demo-Bots (Hauskonto)</small><b>${signed(k.house_bots)}</b><em>${o.settings.bot_fill ? 'Auffüllen an, nach ' + o.settings.bot_fill_seconds + ' s' : 'Auffüllen aus'}</em></div>
      </div>
      <div class="audit ${o.audit.ok ? 'ok' : 'bad'}">${o.audit.ok ? '✓ Kassenprüfung in Ordnung: alle Buchungen gehen auf, kein Konto im Minus, keine verwaiste Treuhand.' : `✗ Kassenprüfung auffällig: Summe ${o.audit.total} Cent, ${o.audit.negative.length} Konten im Minus, ${o.audit.openEscrow.length} verwaiste Treuhand-Konten.`}</div>
      <div class="grid2">
        <div class="card"><b>Gebühren-Einnahmen, letzte 14 Tage</b><div class="bar">${o.days.map(d => `<div title="${d.day}: ${eur(d.fees)} Gebühren · ${d.matches} Duelle · ${eur(d.deposits)} Einzahlungen"><span>${d.fees ? eur(d.fees).replace(' €', '') : ''}</span><i style="height:${d.fees / maxF * 100}%"></i>${d.day.slice(8)}.</div>`).join('')}</div></div>
        <div class="card"><b>Live</b>
          <h2 style="margin-top:10px">Laufende Duelle (${o.live.live.length})</h2>${table([{ h: 'Spiel', f: r => GAME[r.game] }, { h: 'Spieler', f: r => `${esc(r.p1)} – ${esc(r.p2)}${r.disconnected ? ' <span class="pill warn">getrennt</span>' : ''}` }, { h: 'Einsatz', num: 1, f: r => eur(r.stake) }, { h: 'Zeit', num: 1, f: r => r.seconds + ' s' }, { h: '', f: r => `<button class="btn d s" data-abort="${r.id}">Abbrechen</button>` }], o.live.live)}
          <h2>Warteschlangen</h2>${o.live.queues.length ? o.live.queues.map(q => `<div>${GAME[q.game]} · ${eur(q.stake)}: ${q.waiting.map(w => `${esc(w.user)} (${w.seconds} s)`).join(', ')}</div>`).join('') : '<div class="empty">Niemand wartet</div>'}
        </div>
      </div>
      <div class="card"><b>Nach Spiel</b>${table([{ h: 'Spiel', f: r => GAME[r.game] || r.game }, { h: 'Duelle', num: 1, f: r => r.n }, { h: 'Volumen', num: 1, f: r => eur(r.volume) }, { h: 'Gebühren', num: 1, f: r => eur(r.fees) }, { h: 'Ø Dauer', num: 1, f: r => (r.avg_s || 0) + ' s' }, { h: 'Unentschieden', num: 1, f: r => r.n ? Math.round(r.draws / r.n * 100) + ' %' : '–' }], o.byGame)}</div>`;
    $('#main').querySelectorAll('[data-abort]').forEach(b => b.onclick = () => confirm('Duell abbrechen? Beide bekommen ihren Einsatz zurück.') && act(async () => { await api(`/matches/${b.dataset.abort}/abort`, {}); VIEWS.overview(); }, 'Duell abgebrochen'));
  },

  async matches() {
    const f = VIEWS.matches.f || (VIEWS.matches.f = { status: '', game: '', user: '' });
    const rows = await api(`/matches?status=${f.status}&game=${f.game}&user=${f.user}`).catch(e => (toast(e.message, true), []));
    $('#main').innerHTML = `<h1>Duelle</h1><div class="sub">Die letzten 100 Duelle. Klick für Zugverlauf und Buchungen.</div>
      <div class="row"><select id="fs"><option value="">Alle Status</option><option value="running">Läuft</option><option value="finished">Beendet</option><option value="aborted">Abgebrochen</option></select>
      <select id="fg"><option value="">Alle Spiele</option>${Object.entries(GAME).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      ${f.user ? `<span class="pill acc">Spieler #${esc(f.user)} <a id="fu">×</a></span>` : ''}</div>
      <div class="card" id="mt">${table([{ h: '#', f: r => r.id }, { h: 'Start', f: r => dt(r.started_at) }, { h: 'Spiel', f: r => GAME[r.game] }, { h: 'Spieler', f: r => r.players > 2 ? `${r.players} Spieler${r.bots ? ` <span class="pill">${r.bots} Bots</span>` : ''}${r.wn ? ' · 🏆 ' + esc(r.wn) : ''}` : esc(r.p1n) + (r.winner === r.p1 ? ' 🏆' : '') + ' – ' + esc(r.p2n) + (r.winner === r.p2 ? ' 🏆' : '') }, { h: 'Einsatz', num: 1, f: r => eur(r.stake) }, { h: 'Gebühr', num: 1, f: r => eur(r.fee) }, { h: 'Dauer', num: 1, f: r => r.secs + ' s' }, { h: 'Status', f: r => r.status === 'running' ? pill(['Läuft', 'acc']) : r.status === 'aborted' ? pill(['Abgebrochen', 'warn']) : esc(r.reason || '') }], rows, 1)}</div>`;
    $('#fs').value = f.status; $('#fg').value = f.game;
    $('#fs').onchange = e => { f.status = e.target.value; VIEWS.matches(); }; $('#fg').onchange = e => { f.game = e.target.value; VIEWS.matches(); };
    if ($('#fu')) $('#fu').onclick = () => { f.user = ''; VIEWS.matches(); };
    bindRows('#mt', rows, r => openMatch(r.id));
  },

  async users() {
    const q = VIEWS.users.q || '';
    const rows = await api('/users?q=' + encodeURIComponent(q)).catch(e => (toast(e.message, true), []));
    $('#main').innerHTML = `<h1>Spieler</h1><div class="sub">Suche nach Name, ID oder IP-Adresse.</div>
      <form class="row" id="uf"><input id="uq" placeholder="Suchen …" value="${esc(q)}" style="min-width:260px"><button class="btn">Suchen</button></form>
      <div class="card" id="ut">${table([{ h: '#', f: r => r.id }, { h: 'Name', f: r => esc(r.username) }, { h: 'Status', f: r => pill(STATUS[r.status]) }, { h: 'Alter', f: r => pill(AGE[r.age_status]) }, { h: 'Guthaben', num: 1, f: r => eur(r.balance) }, { h: 'Eingezahlt', num: 1, f: r => eur(r.deposits) }, { h: 'Duelle', num: 1, f: r => r.games }, { h: 'Siege', num: 1, f: r => r.games ? Math.round(r.wins / r.games * 100) + ' %' : '–' }, { h: 'Elo', num: 1, f: r => r.elo }, { h: 'Meldungen', num: 1, f: r => r.flags ? `<span class="pill bad">${r.flags}</span>` : '' }, { h: 'Seit', f: r => dt(r.created_at) }], rows, 1)}</div>`;
    $('#uf').onsubmit = e => { e.preventDefault(); VIEWS.users.q = $('#uq').value; VIEWS.users(); };
    bindRows('#ut', rows, r => openUser(r.id));
  },

  async payments() {
    const st = VIEWS.payments.st ?? 'pending';
    const rows = await api(`/payments?kind=${st === 'deposit' ? 'deposit' : 'withdrawal'}&status=${st === 'pending' ? 'pending' : ''}`).catch(e => (toast(e.message, true), []));
    $('#main').innerHTML = `<h1>Ein- und Auszahlungen</h1><div class="sub">Auszahlungen gehen erst nach deiner Freigabe raus. Der Betrag ist beim Antrag schon vom Spielerkonto reserviert.</div>
      <div class="row">${[['pending', 'Offene Auszahlungen'], ['withdrawal', 'Alle Auszahlungen'], ['deposit', 'Einzahlungen']].map(([k, n]) => `<button class="btn ${st === k ? 'p' : ''}" data-st="${k}">${n}</button>`).join('')}</div>
      <div class="card" id="pt">${table([{ h: '#', f: r => r.id }, { h: 'Zeit', f: r => dt(r.created_at) }, { h: 'Spieler', f: r => `<a data-u="${r.user_id}">${esc(r.username)}</a>` }, { h: 'Art', f: r => r.kind === 'deposit' ? 'Einzahlung' : 'Auszahlung' }, { h: 'Betrag', num: 1, f: r => eur(r.amount) }, { h: 'Identität', f: r => pill(AGE[r.age_status]) }, { h: 'Meldungen', f: r => r.flags ? `<span class="pill bad">${r.flags} offen</span>` : '' }, { h: 'Status', f: r => pill([{ pending: 'Offen', succeeded: 'Erfolgreich', failed: 'Fehlgeschlagen', approved: 'Freigegeben', rejected: 'Abgelehnt' }[r.status], { pending: 'warn', succeeded: 'ok', approved: 'ok', failed: 'bad', rejected: 'bad' }[r.status]]) }, { h: '', f: r => r.status === 'pending' && r.kind === 'withdrawal' ? `<button class="btn ok s" data-ap="${r.id}">Freigeben</button> <button class="btn d s" data-rj="${r.id}">Ablehnen</button>` : esc(r.admin_note || '') }], rows)}</div>`;
    $('#main').querySelectorAll('[data-st]').forEach(b => b.onclick = () => { VIEWS.payments.st = b.dataset.st; VIEWS.payments(); });
    $('#main').querySelectorAll('[data-u]').forEach(a => a.onclick = () => openUser(+a.dataset.u));
    $('#main').querySelectorAll('[data-ap]').forEach(b => b.onclick = () => confirm('Auszahlung freigeben?') && act(async () => { await api(`/payments/${b.dataset.ap}/approve`, {}); VIEWS.payments(); }, 'Freigegeben'));
    $('#main').querySelectorAll('[data-rj]').forEach(b => b.onclick = () => { const n = prompt('Grund für die Ablehnung (sieht nur das Team):'); if (n != null) act(async () => { await api(`/payments/${b.dataset.rj}/reject`, { note: n }); VIEWS.payments(); }, 'Abgelehnt – Betrag zurück aufs Spielerkonto'); });
  },

  async flags() {
    const st = VIEWS.flags.st ?? 'open';
    const rows = await api('/flags' + (st ? '?status=' + st : '')).catch(e => (toast(e.message, true), []));
    $('#main').innerHTML = `<h1>Meldungen</h1><div class="sub">Automatisch erkannte Auffälligkeiten: Absprachen, Mehrfachkonten, Geldwäsche-Muster, mögliche Bots. Sie sperren nichts von selbst – du entscheidest.</div>
      <div class="row"><button class="btn ${st === 'open' ? 'p' : ''}" data-st="open">Offen</button><button class="btn ${st === '' ? 'p' : ''}" data-st="">Alle</button></div>
      <div class="card">${table([{ h: 'Priorität', f: r => pill([r.severity, SEV[r.severity]]) }, { h: 'Art', f: r => `<b>${esc(r.kind)}</b>` }, { h: 'Details', f: r => `<span style="white-space:normal">${esc(r.detail)}</span>` }, { h: 'Spieler', f: r => `${r.user_id ? `<a data-u="${r.user_id}">${esc(r.username)}</a>` : ''}${r.other_user_id ? ` ↔ <a data-u="${r.other_user_id}">${esc(r.other_name)}</a>` : ''}` }, { h: 'Duell', f: r => r.match_id ? `<a data-m="${r.match_id}">#${r.match_id}</a>` : '' }, { h: 'Zeit', f: r => dt(r.created_at) }, { h: '', f: r => r.status === 'open' ? `<button class="btn s" data-rs="${r.id}">Erledigt</button>` : `<span class="mut">${esc(r.resolved_note || 'erledigt')}</span>` }], rows)}</div>`;
    $('#main').querySelectorAll('[data-st]').forEach(b => b.onclick = () => { VIEWS.flags.st = b.dataset.st; VIEWS.flags(); });
    $('#main').querySelectorAll('[data-u]').forEach(a => a.onclick = () => openUser(+a.dataset.u));
    $('#main').querySelectorAll('[data-m]').forEach(a => a.onclick = () => openMatch(+a.dataset.m));
    $('#main').querySelectorAll('[data-rs]').forEach(b => b.onclick = () => { const n = prompt('Was wurde entschieden? (z. B. „geprüft, unbedenklich“ oder „Konto gesperrt“)'); if (n != null) act(async () => { await api(`/flags/${b.dataset.rs}/resolve`, { note: n }); VIEWS.flags(); }, 'Erledigt'); });
  },

  async ledger() {
    const f = VIEWS.ledger.f || (VIEWS.ledger.f = { account: '', type: '' });
    const rows = await api(`/ledger?account=${encodeURIComponent(f.account)}&type=${f.type}`).catch(e => (toast(e.message, true), []));
    const TYPES = { deposit: 'Einzahlung', stake: 'Einsatz', payout: 'Gewinn', fee: 'Gebühr', refund: 'Rückzahlung', withdrawal_hold: 'Auszahlung reserviert', withdrawal: 'Auszahlung', withdrawal_reversal: 'Auszahlung storniert', adjustment: 'Korrektur' };
    $('#main').innerHTML = `<h1>Buchungen</h1><div class="sub">Jede Geldbewegung als doppelte Buchung. Einträge mit derselben Buchungs-ID gehören zusammen und ergeben zusammen 0.</div>
      <div class="row"><input id="la" placeholder="Konto, z. B. user:5 oder escrow:%" value="${esc(f.account)}"><select id="lt"><option value="">Alle Arten</option>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><button class="btn" id="lgo">Filtern</button><a class="btn" href="/api/admin/ledger.csv?token=${token}" download>CSV exportieren</a></div>
      <div class="card">${table([{ h: '#', f: r => r.id }, { h: 'Zeit', f: r => dt(r.created_at) }, { h: 'Buchung', f: r => `<span class="mut">${r.tx.slice(0, 8)}</span>` }, { h: 'Konto', f: r => r.user_id ? `<a data-u="${r.user_id}">${esc(r.account)}</a>` : esc(r.account) }, { h: 'Art', f: r => TYPES[r.type] || r.type }, { h: 'Betrag', num: 1, f: r => signed(r.amount) }, { h: 'Duell', f: r => r.match_id ? `<a data-m="${r.match_id}">#${r.match_id}</a>` : '' }, { h: 'Notiz', f: r => esc(r.note || '') }], rows)}</div>`;
    $('#lt').value = f.type;
    $('#lgo').onclick = () => { f.account = $('#la').value; f.type = $('#lt').value; VIEWS.ledger(); };
    $('#main').querySelectorAll('[data-u]').forEach(a => a.onclick = () => openUser(+a.dataset.u));
    $('#main').querySelectorAll('[data-m]').forEach(a => a.onclick = () => openMatch(+a.dataset.m));
  },

  async settings() {
    const { settings: s, allGames } = await api('/settings').catch(e => (toast(e.message, true), { settings: {}, allGames: [] }));
    $('#main').innerHTML = `<h1>Einstellungen</h1><div class="sub">Änderungen gelten sofort für neue Duelle und werden im Protokoll gespeichert.</div>
      <div class="card"><div class="set">
        <label>Demo-Bots</label><label style="color:var(--txt)"><input type="checkbox" id="s-bot" ${s.bot_fill ? 'checked' : ''}> Mehrspieler-Gruppen nach <input id="s-bots" type="number" value="${s.bot_fill_seconds}" style="width:64px"> s mit Bots auffüllen <span class="pill bad">bei Echtgeld aus!</span></label>
        <label>Wartungsmodus</label><label style="color:var(--txt)"><input type="checkbox" id="s-m" ${s.maintenance ? 'checked' : ''}> keine neuen Duelle starten</label>
        <label>Gebühr (% vom Pot)</label><input id="s-fee" type="number" step="0.1" min="0" max="20" value="${s.fee_pct}">
        <label>Einsätze (€, mit Komma getrennt)</label><input id="s-st" value="${s.stakes.map(c => (c / 100).toString().replace('.', ',')).join('; ')}">
        <label>Aktive Spiele</label><div>${allGames.map(g => `<label style="margin-right:14px;color:var(--txt)"><input type="checkbox" class="s-g" value="${g.id}" ${s.games.includes(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('')}</div>
        <label>Einzahlung min. / max. (€)</label><div class="row"><input id="s-min" type="number" value="${s.min_deposit / 100}" style="width:110px"><input id="s-max" type="number" value="${s.max_deposit / 100}" style="width:110px"></div>
        <label>Zeit pro Zug (s)</label><input id="s-turn" type="number" value="${s.turn_seconds}">
        <label>Max. Wartezeit auf Gegner (s)</label><input id="s-q" type="number" value="${s.queue_timeout_seconds}">
        <label>Wartezeit bei Verbindungsabbruch (s)</label><input id="s-rc" type="number" value="${s.reconnect_seconds}">
        <span></span><div><button class="btn p" id="s-save">Speichern</button></div>
      </div></div>`;
    $('#s-save').onclick = () => act(async () => {
      const cents = x => Math.round(parseFloat(String(x).trim().replace(',', '.')) * 100);
      await api('/settings', { maintenance: $('#s-m').checked, fee_pct: +$('#s-fee').value, stakes: $('#s-st').value.split(';').map(cents).filter(Boolean).join(','),
        games: [...document.querySelectorAll('.s-g:checked')].map(c => c.value), min_deposit: cents($('#s-min').value), max_deposit: cents($('#s-max').value),
        turn_seconds: +$('#s-turn').value, bot_fill: $('#s-bot').checked, bot_fill_seconds: +$('#s-bots').value, queue_timeout_seconds: +$('#s-q').value, reconnect_seconds: +$('#s-rc').value });
      VIEWS.settings();
    }, 'Gespeichert');
  },

  async log() {
    const rows = await api('/log').catch(e => (toast(e.message, true), []));
    $('#main').innerHTML = `<h1>Protokoll</h1><div class="sub">Alle Admin-Aktionen und wichtige Spieler-Aktionen (Limits, Selbstsperre).</div>
      <div class="card">${table([{ h: 'Zeit', f: r => dt(r.created_at) }, { h: 'Aktion', f: r => `<b>${esc(r.action)}</b>` }, { h: 'Ziel', f: r => esc(r.target || '') }, { h: 'Details', f: r => `<span class="mut" style="white-space:normal">${esc(r.detail || '')}</span>` }], rows)}</div>`;
  },
};

// ---------- Details: Duell ----------
async function openMatch(id) {
  let d; try { d = await api('/matches/' + id); } catch (e) { return toast(e.message, true); }
  const m = d.match, who = s => s === 1 ? m.p1n : m.p2n;
  const mv = m.moves.map(x => `${(x.ms / 1000).toFixed(1).padStart(6)} s  ${(m.players > 2 ? 'Platz ' + x.seat : who(x.seat)).padEnd(14)} ${x.data.col != null ? 'Spalte ' + (x.data.col + 1) : x.data.cell != null ? 'Feld ' + (x.data.cell + 1) : x.data.guess ? 'rät ' + x.data.guess : x.data.pass != null ? 'gibt Bombe an Platz ' + (x.data.pass + 1) : x.data.charge === false ? 'schubst' : x.data.charge ? 'lädt auf' : JSON.stringify(x.data)}`).join('\n');
  drawer(`<h1>Duell #${m.id}</h1><div class="sub">${GAME[m.game]} · ${dt(m.started_at)}</div>
    <dl class="dl">${m.players > 2 ? `<dt>Spieler</dt><dd>${d.players.map(p => `${p.place ? p.place + '. ' : ''}${p.is_bot ? esc(p.username) + ' <span class="pill">Bot</span>' : `<a data-u="${p.id}">${esc(p.username)}</a>`} ${signed(p.net)}`).join('<br>')}</dd>` : `<dt>Spieler 1</dt><dd><a data-u="${m.p1}">${esc(m.p1n)}</a> <span class="mut">${esc(m.ip1 || '')}</span></dd><dt>Spieler 2</dt><dd><a data-u="${m.p2}">${esc(m.p2n)}</a> <span class="mut">${esc(m.ip2 || '')}</span>${m.ip1 && m.ip1 === m.ip2 ? ' <span class="pill bad">gleiche IP</span>' : ''}</dd>`}
    <dt>Einsatz</dt><dd>${eur(m.stake)} je Spieler · Pot ${eur(m.stake * (m.players || 2))}</dd><dt>Ergebnis</dt><dd>${m.status === 'running' ? pill(['Läuft', 'acc']) : `${RES[m.result] || '–'}${m.winner ? ' – ' + esc(m.winner === m.p1 ? m.p1n : m.p2n) + ' gewinnt' : ''} · ${esc(m.reason || '')}`}</dd>
    <dt>Gebühr</dt><dd>${eur(m.fee)}</dd><dt>Dauer</dt><dd>${m.ended_at ? Math.round((D(m.ended_at) - D(m.started_at)) / 1000) + ' s' : 'läuft'}</dd></dl>
    ${m.status === 'running' ? `<button class="btn d" id="ab">Duell abbrechen (Einsätze zurück)</button>` : ''}
    ${d.flags.length ? `<h2>Meldungen</h2>${d.flags.map(f => `<div>${pill([f.severity, SEV[f.severity]])} <b>${esc(f.kind)}</b> – ${esc(f.detail)}</div>`).join('')}` : ''}
    <h2>Zugverlauf (${m.moves.length} Züge)</h2><div class="moves">${esc(mv) || 'Keine Züge'}</div>
    <h2>Buchungen</h2>${table([{ h: 'Konto', f: r => esc(r.account) }, { h: 'Art', f: r => r.type }, { h: 'Betrag', num: 1, f: r => signed(r.amount) }, { h: 'Zeit', f: r => dt(r.created_at) }], d.ledger)}`);
  $('#drawer').querySelectorAll('[data-u]').forEach(a => a.onclick = () => openUser(+a.dataset.u));
  if ($('#ab')) $('#ab').onclick = () => confirm('Wirklich abbrechen?') && act(async () => { await api(`/matches/${id}/abort`, {}); openMatch(id); }, 'Abgebrochen');
}

// ---------- Details: Spieler ----------
async function openUser(id) {
  let d; try { d = await api('/users/' + id); } catch (e) { return toast(e.message, true); }
  const u = d.user, wins = d.matches.filter(m => m.winner === id).length, fin = d.matches.filter(m => m.result && m.result !== 'aborted').length;
  drawer(`<h1>${esc(u.username)} <span class="mut" style="font-size:14px">#${u.id}</span></h1><div class="sub">Konto seit ${dt(u.created_at)} · letzte IP ${esc(u.last_ip || '–')}</div>
    <div class="kpis"><div class="kpi"><small>Guthaben</small><b>${eur(d.balance)}</b></div><div class="kpi"><small>Ergebnis aus Duellen</small><b>${signed(d.net_games)}</b></div><div class="kpi"><small>Duelle / Siege</small><b>${fin} / ${fin ? Math.round(wins / fin * 100) : 0} %</b></div><div class="kpi"><small>Elo</small><b>${u.elo}</b></div></div>
    <dl class="dl"><dt>Status</dt><dd>${pill(STATUS[u.status])}${u.excluded_until ? ` bis ${dt(u.excluded_until)}` : ''} ${u.status === 'blocked' ? `<button class="btn ok s" id="unb">Entsperren</button>` : `<button class="btn d s" id="blk">Sperren</button>`}</dd>
    <dt>Alter / Identität</dt><dd><select id="age">${Object.entries(AGE).map(([k, [n]]) => `<option value="${k}" ${u.age_status === k ? 'selected' : ''}>${n}</option>`).join('')}</select> <span class="mut">Geburtsdatum ${esc(u.birthdate || '–')}</span></dd>
    <dt>Einzahlungslimit</dt><dd>${u.deposit_limit_month != null ? eur(u.deposit_limit_month) + ' / Monat (vom Spieler gesetzt)' : 'keins gesetzt'}</dd>
    <dt>Gleiche IP</dt><dd>${d.same_ip.length ? d.same_ip.map(x => `<a data-u="${x.id}">${esc(x.username)}</a>`).join(', ') + ' <span class="pill warn">prüfen</span>' : '<span class="mut">keine</span>'}</dd></dl>
    <h2>Guthaben korrigieren</h2><div class="row"><input id="adj" type="text" placeholder="Betrag in €, z. B. 5 oder -2,50" style="width:190px"><input id="adjr" placeholder="Grund (Pflicht)" style="flex:1;min-width:180px"><button class="btn" id="adjb">Buchen</button></div>
    <h2>Interne Notiz</h2><textarea id="note" rows="2" style="width:100%">${esc(u.admin_note || '')}</textarea><button class="btn s" id="noteb" style="margin-top:6px">Notiz speichern</button>
    ${d.flags.length ? `<h2>Meldungen (${d.flags.length})</h2>${d.flags.map(f => `<div style="margin:4px 0">${pill([f.severity, SEV[f.severity]])} <b>${esc(f.kind)}</b> – ${esc(f.detail)} <span class="mut">${dt(f.created_at)} · ${f.status === 'open' ? 'offen' : 'erledigt'}</span></div>`).join('')}` : ''}
    <h2>Häufigste Gegner</h2>${table([{ h: 'Gegner', f: r => `<a data-u="${r.oid}">${esc(r.name)}</a>` }, { h: 'Duelle', num: 1, f: r => r.n }, { h: 'Davon gewonnen', num: 1, f: r => r.w }], d.opponents)}
    <h2>Duelle</h2>${table([{ h: '#', f: r => `<a data-m="${r.id}">${r.id}</a>` }, { h: 'Zeit', f: r => dt(r.started_at) }, { h: 'Spiel', f: r => GAME[r.game] }, { h: 'Gegner', f: r => esc(r.opp) }, { h: 'Einsatz', num: 1, f: r => eur(r.stake) }, { h: 'Ergebnis', f: r => r.result === 'aborted' ? 'abgebrochen' : r.result === 'draw' ? 'unentschieden' : r.winner === id ? '<span class="pos">gewonnen</span>' : '<span class="neg">verloren</span>' }, { h: 'Grund', f: r => esc(r.reason || '') }], d.matches)}
    <h2>Zahlungen</h2>${table([{ h: 'Zeit', f: r => dt(r.created_at) }, { h: 'Art', f: r => r.kind === 'deposit' ? 'Einzahlung' : 'Auszahlung' }, { h: 'Betrag', num: 1, f: r => eur(r.amount) }, { h: 'Status', f: r => r.status }], d.payments)}
    <h2>Kontobuchungen</h2>${table([{ h: 'Zeit', f: r => dt(r.created_at) }, { h: 'Art', f: r => r.type }, { h: 'Betrag', num: 1, f: r => signed(r.amount) }, { h: 'Notiz', f: r => esc(r.note || '') }], d.ledger)}`);
  const D = $('#drawer');
  D.querySelectorAll('[data-u]').forEach(a => a.onclick = () => openUser(+a.dataset.u));
  D.querySelectorAll('[data-m]').forEach(a => a.onclick = () => openMatch(+a.dataset.m));
  if ($('#blk')) $('#blk').onclick = () => { const r = prompt('Grund für die Sperre:'); if (r) act(async () => { await api(`/users/${id}/status`, { status: 'blocked', reason: r }); openUser(id); }, 'Gesperrt'); };
  if ($('#unb')) $('#unb').onclick = () => act(async () => { await api(`/users/${id}/status`, { status: 'active' }); openUser(id); }, 'Entsperrt');
  $('#age').onchange = e => act(async () => { await api(`/users/${id}/age`, { age_status: e.target.value }); }, 'Altersstatus gespeichert');
  $('#adjb').onclick = () => { const c = Math.round(parseFloat($('#adj').value.replace(',', '.')) * 100); if (!c) return toast('Betrag fehlt', true); if (confirm(`${eur(c)} buchen?`)) act(async () => { await api(`/users/${id}/adjust`, { amount: c, reason: $('#adjr').value }); openUser(id); }, 'Gebucht'); };
  $('#noteb').onclick = () => act(() => api(`/users/${id}/note`, { note: $('#note').value }), 'Notiz gespeichert');
}

token ? shell() : loginView();
