// Tic-Tac-Toe mit Verschwinden: jeder hat höchstens 3 Zeichen, beim 4. verschwindet das älteste.
const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
module.exports = {
  id: 'ttt', name: 'Tic-Tac-Toe mit Verschwinden', turnBased: true,
  create() { return { board: Array(9).fill(0), turn: 1, hist: { 1: [], 2: [] }, moves: 0, line: null }; },
  view(s, seat) {
    // Das Zeichen, das beim nächsten Zug des jeweiligen Spielers verschwindet, wird markiert.
    const fade = [1, 2].map(p => s.hist[p].length === 3 ? s.hist[p][0] : null);
    return { board: s.board, turn: s.turn, you: seat, fade, line: s.line };
  },
  move(s, seat, d) {
    if (s.turn !== seat) return { error: 'Nicht dran' };
    const i = d && Number.isInteger(d.cell) ? d.cell : -1;
    if (i < 0 || i > 8 || s.board[i]) return { error: 'Feld belegt' };
    if (s.hist[seat].length === 3) { const old = s.hist[seat].shift(); s.board[old] = 0; }
    s.board[i] = seat; s.hist[seat].push(i); s.moves++;
    const line = LINES.find(l => l.every(k => s.board[k] === seat));
    if (line) { s.line = line; return { end: seat === 1 ? 'p1' : 'p2', reason: 'Drei in einer Reihe' }; }
    if (s.moves >= 40) return { end: 'draw', reason: 'Zuglimit erreicht' };
    s.turn = 3 - seat; return {};
  },
};
