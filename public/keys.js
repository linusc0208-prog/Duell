// Tastatur-Steuerung für den PC: Pfeiltasten zum Lenken, Leertaste für die Hauptaktion, Enter halten zum Auszahlen.
// Auf Handy und Tablet bleibt alles beim Antippen; der Tasten-Hinweis erscheint nur mit Maus.
const KB = { down: new Set(), h: null, pc: matchMedia('(hover:hover) and (pointer:fine)').matches };
const KB_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Enter'];
KB.vec = () => {
  const d = KB.down, x = (d.has('ArrowRight') ? 1 : 0) - (d.has('ArrowLeft') ? 1 : 0), y = (d.has('ArrowDown') ? 1 : 0) - (d.has('ArrowUp') ? 1 : 0), l = Math.hypot(x, y);
  return l ? [+(x / l).toFixed(2), +(y / l).toFixed(2)] : [0, 0];
};
KB.arrow = k => k.startsWith('Arrow');
addEventListener('keydown', e => {
  if (!KB.h || !M || M.ended || (e.target.closest && e.target.closest('input,textarea,select'))) return;
  if (!KB_KEYS.includes(e.key)) return; e.preventDefault(); if (e.repeat) return;
  KB.down.add(e.key); KB.h.down && KB.h.down(e.key); if (KB.arrow(e.key) && KB.h.dir) KB.h.dir(KB.vec());
});
addEventListener('keyup', e => {
  if (!KB.down.has(e.key)) return; KB.down.delete(e.key);
  if (!KB.h) return; KB.h.up && KB.h.up(e.key); if (KB.arrow(e.key) && KB.h.dir) KB.h.dir(KB.vec());
});
addEventListener('blur', () => { if (KB.h) for (const k of [...KB.down]) { KB.down.delete(k); KB.h.up && KB.h.up(k); } if (KB.h && KB.h.dir) KB.h.dir([0, 0]); });
const mv = d => send({ t: 'move', data: d });
const clickIf = sel => { const b = $(sel); if (b && !b.disabled) b.click(); };

// Steuerung je Spiel
const KEYMAP = {
  sumo: { hint: 'Pfeiltasten = laufen · Leertaste halten = Schubsen aufladen, loslassen = Stoß',
    dir: v => mv({ mx: v[0], my: v[1] }), down: k => k === ' ' && mv({ charge: true }), up: k => k === ' ' && mv({ charge: false }) },
  snakeio: { hint: 'Pfeiltasten = lenken (auch schräg) · Leertaste halten = Boost · Enter halten = Auszahlen',
    dir: v => (v[0] || v[1]) && mv({ mx: v[0], my: v[1] }), down: k => { if (k === ' ') mv({ boost: true }); if (k === 'Enter') ARENA.holding = true; },
    up: k => { if (k === ' ') mv({ boost: false }); if (k === 'Enter') ARENA.holding = false; } },
  holeio: { hint: 'Pfeiltasten = lenken (auch schräg) · Enter halten = Auszahlen',
    dir: v => (v[0] || v[1]) && mv({ mx: v[0], my: v[1] }), down: k => { if (k === 'Enter') ARENA.holding = true; }, up: k => { if (k === 'Enter') ARENA.holding = false; } },
  dare: { hint: '← → = Wippe kippen (die Kugel rollt dorthin) · Leertaste = Aussteigen',
    dir: v => mv({ tilt: v[0] * .8 }), down: k => k === ' ' && clickIf('#dco') },
  foo: { hint: 'Leertaste = Pot nehmen', down: k => k === ' ' && clickIf('#fout') },
  nerve: { hint: 'Leertaste = Aussteigen', down: k => k === ' ' && clickIf('#nco') },
  stop: { hint: 'Leertaste = Start und Stopp', down: k => k === ' ' && clickIf('#swb') },
  hue: { hint: '← → = Farbe verschieben (gedrückt halten) · Enter = Bestätigen',
    down: k => { if (k === 'Enter') return clickIf('#hok'); if (k === 'ArrowLeft' || k === 'ArrowRight') KEYMAP.hue.run(); },
    run() { clearInterval(KEYMAP.hue.iv); const step = () => { const s = $('#hsl'); if (!s || s.disabled) return; const d = (KB.down.has('ArrowRight') ? 1 : 0) - (KB.down.has('ArrowLeft') ? 1 : 0); if (!d) return clearInterval(KEYMAP.hue.iv); s.value = (+s.value + d * 2 + 360) % 360; s.oninput(); }; step(); KEYMAP.hue.iv = setInterval(step, 40); } },
};
// Nach dem Aufbau eines Spiels aufrufen: aktiviert die Tasten und zeigt am PC den Hinweis
KB.attach = game => {
  KB.h = KEYMAP[game] || null; KB.down.clear();
  if (KB.h && KB.pc && $('#board') && !$('#kbhint')) $('#board').insertAdjacentHTML('afterend', `<div class="kbhint" id="kbhint">⌨ ${KB.h.hint}</div>`);
};
KB.detach = () => { clearInterval(KEYMAP.hue.iv); KB.h = null; KB.down.clear(); };
