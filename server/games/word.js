// Wort-Duell: beide raten gleichzeitig dasselbe Wort. Das Wort bleibt auf dem Server, bis das Duell vorbei ist.
// Wer weniger Versuche braucht, gewinnt; bei gleich vielen Versuchen die schnellere Zeit.
const { ANSWERS, VALID } = require('./words');
const MAXT = 6, LIMIT_MS = 120000;
const judge = (word, g) => {
  const res = Array(5).fill('n'), cnt = {};
  for (let i = 0; i < 5; i++) { if (g[i] === word[i]) res[i] = 'g'; else cnt[word[i]] = (cnt[word[i]] || 0) + 1; }
  for (let i = 0; i < 5; i++) if (res[i] !== 'g' && cnt[g[i]] > 0) { res[i] = 'y'; cnt[g[i]]--; }
  return res;
};
module.exports = {
  id: 'word', name: 'Wort-Duell', turnBased: false, limitMs: LIMIT_MS,
  create() {
    return { word: ANSWERS[Math.floor(Math.random() * ANSWERS.length)], start: Date.now(),
      p: { 1: { rows: [], done: false, solvedAt: null }, 2: { rows: [], done: false, solvedAt: null } } };
  },
  view(s, seat, ended) {
    const me = s.p[seat], op = s.p[3 - seat];
    return { you: seat, rows: me.rows, done: me.done, max: MAXT, leftMs: Math.max(0, LIMIT_MS - (Date.now() - s.start)),
      // Vom Gegner nur die Farben, nie die Buchstaben
      opp: { colors: op.rows.map(r => r.res), done: op.done, solved: !!op.solvedAt }, word: ended ? s.word : undefined };
  },
  move(s, seat, d) {
    const me = s.p[seat];
    if (me.done) return { error: 'Du bist schon fertig' };
    const g = String(d && d.guess || '').toUpperCase();
    if (!/^[A-Z]{5}$/.test(g)) return { error: '5 Buchstaben' };
    if (!VALID.has(g)) return { error: 'Kein bekanntes Wort', soft: true };
    const res = judge(s.word, g);
    me.rows.push({ g, res });
    if (res.every(x => x === 'g')) { me.done = true; me.solvedAt = Date.now() - s.start; }
    else if (me.rows.length >= MAXT) me.done = true;
    return this.check(s);
  },
  // Prüft, ob das Duell entschieden ist
  check(s, timeUp = false) {
    const a = s.p[1], b = s.p[2];
    if (!timeUp && !(a.done && b.done)) {
      // Früh entscheiden, wenn einer gelöst hat und der andere schon mehr Versuche ohne Lösung hat
      if (a.solvedAt != null && !b.done && b.rows.length >= a.rows.length) return { end: 'p1', reason: 'Gegner kann nicht mehr gleichziehen' };
      if (b.solvedAt != null && !a.done && a.rows.length >= b.rows.length) return { end: 'p2', reason: 'Gegner kann nicht mehr gleichziehen' };
      return {};
    }
    const score = p => p.solvedAt == null ? [99, Infinity] : [p.rows.length, p.solvedAt];
    const [ta, ma] = score(a), [tb, mb] = score(b);
    if (ta !== tb) return { end: ta < tb ? 'p1' : 'p2', reason: 'Weniger Versuche' };
    if (ta === 99) return { end: 'draw', reason: 'Keiner hat das Wort' };
    if (ma !== mb) return { end: ma < mb ? 'p1' : 'p2', reason: 'Gleich viele Versuche – schneller' };
    return { end: 'draw', reason: 'Exakt gleich' };
  },
  timeout(s) { for (const k of [1, 2]) s.p[k].done = true; return this.check(s, true); },
};
