// Augenmaß und Timing: Stoppuhr-Duell, Genau die Mitte, Farbgedächtnis, Schätz-Duell, Perfekter Kreis, Bauchgefühl.
const { makeRoundsGame } = require('./rounds');
const f2 = v => v.toFixed(2).replace('.', ','), f1 = v => v.toFixed(1).replace('.', ',');
const num = v => Number(v).toLocaleString('de-DE');
const rnd = n => Math.floor(Math.random() * n);
const finite = x => typeof x === 'number' && Number.isFinite(x);

// ---------- Stoppuhr-Duell ----------
const stop = makeRoundsGame({
  id: 'stop', name: 'Stoppuhr-Duell', limit: 25,
  task: () => ({ tg: Math.round((5 + Math.random() * 9) * 20) / 20, st: [null, null] }),
  pub: t => ({ tg: t.tg }),
  // Start und Stopp misst der Server – die Uhr im Handy ist nur Anzeige
  live(s, i, v) { if (v !== 'start' || s.phase !== 'answer' || s.task.st[i] != null) return 'Nicht möglich'; s.task.st[i] = Date.now(); s.rev++; return null; },
  judge(t, a, s, i) { if (!a.stop || t.st[i] == null) return { error: 'Erst starten' }; const v = (Date.now() - t.st[i]) / 1000; return { pts: -Math.abs(v - t.tg), disp: f2(v) + ' s' }; },
  bot: (t, sk, n3) => { const v = t.tg + n3() * (.9 - .72 * sk) * t.tg / 10; return { pts: -Math.abs(v - t.tg), disp: f2(v) + ' s' }; },
  botDelay: t => t.tg + 1, truth: t => 'Ziel ' + f2(t.tg) + ' s',
});

// ---------- Genau die Mitte ----------
const half = makeRoundsGame({
  id: 'half', name: 'Genau die Mitte', limit: 12,
  task: () => { const L = 35 + Math.random() * 55; return { L, X: Math.random() * (100 - L) }; },
  pub: t => ({ L: t.L, X: t.X }),
  judge(t, a) { if (!finite(a.x)) return { error: 'Ungültig' }; const mid = t.X + t.L / 2, e = Math.abs(a.x - mid) / t.L * 100; return { pts: -e, disp: f1(e) + ' % daneben', x: a.x }; },
  bot(t, sk, n3) { const mid = t.X + t.L / 2, e = Math.abs(n3()) * (9 - 7 * sk), x = mid + (Math.random() < .5 ? -1 : 1) * e * t.L / 100; return { pts: -e, disp: f1(e) + ' % daneben', x }; },
  reveal: (t, ans) => ({ mid: t.X + t.L / 2, xs: ans.map(a => a ? a.x : null) }),
});

// ---------- Farbgedächtnis ----------
const hue = makeRoundsGame({
  id: 'hue', name: 'Farbgedächtnis', showSec: 2, limit: 15,
  task: () => ({ H: rnd(360), start: rnd(360) }),
  pub: (t, ph) => ph === 'show' ? { H: t.H, start: t.start } : { start: t.start }, // nach 2 s ist die Zielfarbe weg
  judge(t, a) { if (!finite(a.h)) return { error: 'Ungültig' }; const v = ((Math.round(a.h) % 360) + 360) % 360, d = Math.min(Math.abs(v - t.H), 360 - Math.abs(v - t.H)), sc = Math.max(0, Math.round(100 - d * 1.5)); return { pts: sc, disp: sc + ' %', h: v }; },
  bot(t, sk, n3) { const d = Math.abs(n3()) * (40 - 30 * sk), sc = Math.max(0, Math.round(100 - d * 1.5)); return { pts: sc, disp: sc + ' %', h: Math.round(t.H + (Math.random() < .5 ? -d : d) + 360) % 360 }; },
  reveal: (t, ans) => ({ H: t.H, hs: ans.map(a => a ? a.h : null) }),
});

// ---------- Schätz-Duell ----------
const Q = [
  { t: 'Wie hoch ist die Zugspitze?', a: 2962, u: 'm' }, { t: 'Wie hoch ist der Mount Everest?', a: 8849, u: 'm' },
  { t: 'In welchem Jahr fiel die Berliner Mauer?', a: 1989, y: 1 }, { t: 'In welchem Jahr landeten zum ersten Mal Menschen auf dem Mond?', a: 1969, y: 1 },
  { t: 'Wie viele Knochen hat ein erwachsener Mensch?', a: 206 }, { t: 'Wie viele Tasten hat ein klassisches Klavier?', a: 88 },
  { t: 'Wie weit ist der Mond im Schnitt von der Erde entfernt?', a: 384400, u: 'km' }, { t: 'Wie viele Länder sind Mitglied der EU?', a: 27 },
  { t: 'In welchem Jahr wurde die Bundesrepublik Deutschland gegründet?', a: 1949, y: 1 }, { t: 'Wie hoch ist der Berliner Fernsehturm?', a: 368, u: 'm' },
  { t: 'Wie viele Minuten hat ein Tag?', a: 1440 }, { t: 'Wie lang ist der Rhein?', a: 1233, u: 'km' },
  { t: 'Wie viele Einwohner hat Deutschland (in Millionen)?', a: 84 }, { t: 'In welchem Jahr begann der Erste Weltkrieg?', a: 1914, y: 1 },
  { t: 'Wie hoch ist der Eiffelturm (mit Antenne)?', a: 330, u: 'm' }, { t: 'Wie viele Bundesländer hat Deutschland?', a: 16 },
  { t: 'Wie tief ist der Bodensee an der tiefsten Stelle?', a: 251, u: 'm' }, { t: 'In welchem Jahr wurde der Euro als Bargeld eingeführt?', a: 2002, y: 1 },
  { t: 'Wie viele Zähne hat ein erwachsener Mensch?', a: 32 }, { t: 'Wie lang ist die Chinesische Mauer ungefähr?', a: 21196, u: 'km' },
  { t: 'Wie schnell ist der Schall in Luft?', a: 343, u: 'm/s' }, { t: 'In welchem Jahr erschien das erste iPhone?', a: 2007, y: 1 },
  { t: 'Wie viele Herzschläge hat ein Mensch in Ruhe pro Minute im Schnitt?', a: 70 }, { t: 'Wie viele Sekunden hat eine Stunde?', a: 3600 },
  { t: 'Wie hoch ist der Kölner Dom?', a: 157, u: 'm' }, { t: 'In welchem Jahr wurde Deutschland wiedervereinigt?', a: 1990, y: 1 },
  { t: 'Wie viele Felder hat ein Schachbrett?', a: 64 }, { t: 'Wie lang ist ein Marathon?', a: 42195, u: 'm' },
  { t: 'Wie viele Tage hat ein Schaltjahr?', a: 366 }, { t: 'Wie weit ist es von Berlin nach München (Luftlinie)?', a: 504, u: 'km' },
];
const est = makeRoundsGame({
  id: 'est', name: 'Schätz-Duell', limit: 25, tieBoth: true,
  task: s => { let k; do k = rnd(Q.length); while (s.used.includes(k) && s.used.length < Q.length); s.used.push(k); return { ...Q[k] }; },
  pub: t => ({ q: t.t + (t.u ? ` (in ${t.u})` : '') }),
  judge(t, a) { const v = Number(a.v); if (!finite(v)) return { error: 'Zahl eingeben' }; return { pts: -Math.abs(v - t.a), disp: num(v) }; },
  bot(t, sk) { const v = t.y ? t.a + rnd(31) - 15 : Math.max(1, Math.round(t.a * (1 + (Math.random() * 2 - 1) * (.5 - .35 * sk)))); return { pts: -Math.abs(v - t.a), disp: num(v) }; },
  botDelay: () => 4 + Math.random() * 8, truth: t => num(t.a) + (t.u ? ' ' + t.u : ''),
});

// ---------- Perfekter Kreis ----------
function roundness(pts) {
  if (!Array.isArray(pts) || pts.length < 15 || pts.length > 600) return null;
  const P = pts.filter(p => Array.isArray(p) && finite(p[0]) && finite(p[1])); if (P.length < 15) return null;
  let mx = 0, my = 0; P.forEach(([x, y]) => { mx += x; my += y; }); mx /= P.length; my /= P.length;
  const rs = P.map(([x, y]) => Math.hypot(x - mx, y - my)), R = rs.reduce((a, b) => a + b) / rs.length;
  if (R < .12) return null;
  let cov = 0; for (let i = 1; i < P.length; i++) { let d = Math.atan2(P[i][1] - my, P[i][0] - mx) - Math.atan2(P[i - 1][1] - my, P[i - 1][0] - mx); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; cov += d; }
  const mad = rs.reduce((a, r) => a + Math.abs(r - R), 0) / rs.length;
  return Math.max(0, 100 * (1 - mad / R * 2.4) * Math.min(1, Math.abs(cov) / (2 * Math.PI)));
}
const circle = makeRoundsGame({
  id: 'circle', name: 'Perfekter Kreis', limit: 25,
  task: () => ({}), pub: () => ({}),
  judge(t, a) { const s = roundness(a.pts); if (s == null) return { error: 'Zu kurz oder zu klein – zeichne einen ganzen, großen Kreis' }; return { pts: s, disp: f1(s) + ' %' }; },
  bot(t, sk, n3) { const s = Math.max(40, Math.min(99.3, 74 + 20 * sk + n3() * 3.5)); return { pts: s, disp: f1(s) + ' %' }; },
});

// ---------- Bauchgefühl (5 verschiedene Aufgaben, Punkte werden addiert) ----------
const W = 720, H = 540, sc = (e, tol) => Math.round(100 * Math.exp(-.7 * (e / tol) ** 2));
const TASKS = ['count', 'track', 'angle', 'tempo', 'split'];
const percept = makeRoundsGame({
  id: 'percept', name: 'Bauchgefühl', mode: 'total', rounds: 5,
  showSec: t => t.k === 'count' ? 2.6 : 0.6, limit: t => t.k === 'tempo' ? 16 : 20,
  task(s, k) {
    const type = TASKS[k];
    if (type === 'count') { const n = 45 + rnd(41), pts = []; let g = 0; while (pts.length < n && g++ < 5000) { const x = 50 + Math.random() * (W - 100), y = 60 + Math.random() * (H - 110); if (pts.every(q => Math.hypot(q[0] - x, q[1] - y) > 24)) pts.push([Math.round(x), Math.round(y)]); } return { k: type, pts, n: pts.length }; }
    if (type === 'track') { const g = 1500, x0 = 60, y0 = H - 70, vy = -(720 + Math.random() * 140), TT = 2 * -vy / g, xl = (.5 + Math.random() * .42) * W; return { k: type, g, x0, y0, vy, vx: (xl - x0) / TT, vis: .4 + Math.random() * .16, xl }; }
    if (type === 'angle') return { k: type, tg: 15 + rnd(151) };
    if (type === 'tempo') return { k: type, iv: 400 + rnd(200) };
    const len = 380 + rnd(220), x1 = (W - len) / 2, f = 10 + rnd(81), fromL = Math.random() < .5; return { k: type, len, x1, f, fromL, tx: fromL ? x1 + len * f / 100 : x1 + len - len * f / 100 };
  },
  pub(t, ph) {
    if (t.k === 'count') return ph === 'show' ? { k: t.k, pts: t.pts } : { k: t.k };
    if (t.k === 'track') return { k: t.k, g: t.g, x0: t.x0, y0: t.y0, vy: t.vy, vx: t.vx, vis: t.vis };
    if (t.k === 'split') return { k: t.k, len: t.len, x1: t.x1, f: t.f, fromL: t.fromL };
    return { ...t };
  },
  judge(t, a) {
    const r = this.judge0(t, a); if (r.error) return r; r.pts = Math.round(r.pts); r.disp = r.pts + ' Punkte'; return r;
  },
  judge0(t, a) {
    if (t.k === 'count') { const v = Number(a.v); if (!finite(v)) return { error: 'Zahl eingeben' }; return { pts: sc(Math.abs(v - t.n) / t.n, .2) }; }
    if (t.k === 'track') { if (!finite(a.x)) return { error: 'Ungültig' }; return { pts: sc(Math.abs(a.x - t.xl), 55), x: a.x }; }
    if (t.k === 'angle') { if (!finite(a.a)) return { error: 'Ungültig' }; return { pts: sc(Math.abs(a.a - t.tg), 8) }; }
    if (t.k === 'tempo') { if (!finite(a.ji)) return { error: 'Ungültig' }; const ji = Math.max(0, a.ji), off = finite(a.off) ? Math.abs(a.off) : 250, n = Math.max(0, Math.min(8, a.n | 0));
      return { pts: n < 8 ? Math.round(n / 8 * 20) : sc(.7 * ji + .3 * Math.min(off, 250), 60) }; }
    if (!finite(a.x)) return { error: 'Ungültig' }; return { pts: sc(Math.abs(a.x - t.tx) / t.len, .05), x: a.x };
  },
  truth: t => t.k === 'count' ? `Es waren ${t.n} Punkte` : t.k === 'angle' ? `Ziel ${t.tg}°` : t.k === 'split' ? `${t.f} % der Linie` : t.k === 'track' ? 'Orange = Landepunkt' : 'Takt: ' + Math.round(60000 / t.iv) + ' Schläge pro Minute',
  bot(t, sk, n3) { const p = Math.max(3, Math.min(99, Math.round(58 + 34 * sk + n3() * 34))); return { pts: p, disp: p + ' Punkte' }; },
  botDelay: t => t.k === 'tempo' ? 9 : 3 + Math.random() * 4,
  reveal: (t, ans) => t.k === 'track' ? { xl: t.xl } : t.k === 'split' ? { tx: t.tx } : t.k === 'angle' ? { tg: t.tg } : t.k === 'count' ? { pts: t.pts, n: t.n } : null,
});

module.exports = [stop, half, hue, est, circle, percept];
