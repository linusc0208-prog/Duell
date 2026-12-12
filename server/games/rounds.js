// Baukasten für Runden-Duelle zu zweit (Augenmaß und Timing). Beide spielen dieselbe Aufgabe gleichzeitig,
// der Server erzeugt die Aufgabe, nimmt die Antworten an und bewertet sie. Die Lösung bleibt auf dem Server,
// bis beide geantwortet haben. Modus „firstTo“: wer zuerst N Runden holt; Modus „total“: feste Rundenzahl, Summe zählt.
const n3 = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
const RESULT_PAUSE = 2.6, MAX_ROUNDS = 7;
function makeRoundsGame(def) {
  const mode = def.mode || 'firstTo', need = def.need || 2;
  return {
    id: def.id, name: def.name, realtime: true, minPlayers: 2, maxPlayers: 2, tickHz: 10, sendEvery: 3,
    create(players) {
      const s = { P: players.map(p => ({ ...p, in: true, place: null })), score: [0, 0], tot: [0, 0], round: 0, phase: 'intro', pt: 1.2, rev: 0, hist: [], used: [] };
      return s;
    },
    newRound(s) {
      s.round++; s.task = def.task(s, s.round - 1); s.ans = [null, null]; s.res = null; s.since = 0;
      s.phase = def.showSec ? 'show' : 'answer'; s.pt = def.showSec ? (typeof def.showSec === 'function' ? def.showSec(s.task) : def.showSec) : 0;
      s.limit = typeof def.limit === 'function' ? def.limit(s.task) : def.limit;
      s.botAt = s.P.map(p => p.bot ? (def.botDelay ? def.botDelay(s.task) : 1.5 + Math.random() * 3.5) : null);
      s.rev++;
    },
    answer(s, i, a) {
      if (s.phase !== 'answer' || s.ans[i]) return 'Nicht möglich';
      const r = def.judge.call(def, s.task, a, s, i); if (r && r.error) return r.error;
      s.ans[i] = r; s.rev++; return null;
    },
    input(s, i, d) {
      if (def.live && d && d.live) { const e = def.live(s, i, d.live); return e ? { error: e } : {}; }
      const e = this.answer(s, i, d || {}); return e ? { error: e, soft: true } : {};
    },
    forfeit(s, i) { s.phase = 'over'; s.endText = { [i]: 'Aufgegeben', [1 - i]: 'Der Gegner hat aufgegeben' }; return { end: 1 - i, reason: 'Aufgegeben' }; },
    score(s) {
      const [a, b] = s.ans.map(x => x || { pts: -1e9, disp: 'keine Antwort' });
      let w = a.pts > b.pts ? 0 : b.pts > a.pts ? 1 : -1;
      if (mode === 'firstTo') { if (w >= 0) s.score[w]++; else if (def.tieBoth) { s.score[0]++; s.score[1]++; } }
      else { s.score[0] += Math.max(0, Math.round(a.pts)); s.score[1] += Math.max(0, Math.round(b.pts)); }
      s.res = { w, a: a.disp, b: b.disp, ap: a.pts, bp: b.pts, truth: def.truth ? def.truth(s.task) : null, reveal: def.reveal ? def.reveal(s.task, s.ans) : null };
      s.hist.push({ w, a: a.pts, b: b.pts }); s.phase = 'result'; s.pt = RESULT_PAUSE; s.rev++;
      // Ist das Duell entschieden?
      let end;
      if (mode === 'firstTo') {
        const [x, y] = s.score;
        if ((x >= need || y >= need) && x !== y) end = x > y ? 0 : 1;
        else if (s.round >= MAX_ROUNDS) end = x > y ? 0 : y > x ? 1 : null;
      } else if (s.round >= def.rounds) { const [x, y] = s.score; end = x > y ? 0 : y > x ? 1 : null; }
      if (end !== undefined) {
        s.phase = 'over'; s.final = true; const [x, y] = s.score, unit = mode === 'firstTo' ? 'Runden' : 'Punkte';
        s.endText = end == null ? null : { [end]: `${s.score[end]}:${s.score[1 - end]} ${unit} – du warst genauer`, [1 - end]: `${s.score[1 - end]}:${s.score[end]} ${unit} – ${s.P[end].name} war genauer` };
        return { end, reason: end == null ? 'Gleichstand' : 'Mehr ' + unit, event: 'result' };
      }
      return { event: 'result' };
    },
    tick(s, dt) {
      if (s.phase === 'over') return {};
      s.pt -= dt;
      if (s.phase === 'intro') { if (s.pt <= 0) this.newRound(s); return {}; }
      if (s.phase === 'show') { if (s.pt <= 0) { s.phase = 'answer'; s.since = 0; s.rev++; } return {}; }
      if (s.phase === 'answer') {
        s.since += dt;
        if (def.onTick) def.onTick(s, dt);
        s.P.forEach((p, i) => { if (p.bot && !s.ans[i] && s.since >= s.botAt[i]) s.ans[i] = def.bot(s.task, p.sk || .6, n3); });
        if ((s.ans[0] && s.ans[1]) || s.since >= s.limit) return this.score(s);
        return {};
      }
      if (s.phase === 'result') { if (s.pt <= 0) { s.phase = 'next'; this.newRound(s); } }
      return {};
    },
    view(s, i) {
      const o = 1 - i, r = s.res;
      return { kind: 'rounds', game: def.id, you: i, names: s.P.map(p => p.name), mode, need, total: def.rounds || null, round: s.round, phase: s.phase === 'next' ? 'answer' : s.phase,
        task: s.task ? def.pub(s.task, s.phase) : null, left: s.phase === 'answer' ? Math.max(0, s.limit - s.since) : s.phase === 'show' ? s.pt : 0,
        mine: s.ans ? s.ans[i] && s.ans[i].disp : null, opDone: !!(s.ans && s.ans[o]), score: [s.score[i], s.score[o]],
        res: r && (s.phase === 'result' || s.phase === 'over') ? { w: r.w < 0 ? 0 : r.w === i ? 1 : 2, me: i === 0 ? r.a : r.b, op: i === 0 ? r.b : r.a, mp: i === 0 ? r.ap : r.bp, opp: i === 0 ? r.bp : r.ap, truth: r.truth, reveal: r.reveal } : null };
    },
  };
}
module.exports = { makeRoundsGame, n3 };
