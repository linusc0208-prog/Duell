// Vier gewinnt (7 Spalten × 6 Reihen). Der Server prüft jeden Zug.
const C = 7, R = 6;
module.exports = {
  id: 'connect4', name: 'Vier gewinnt', turnBased: true,
  create() { return { board: Array(C * R).fill(0), turn: 1, moves: 0, last: null, line: null }; },
  view(s, seat) { return { board: s.board, turn: s.turn, you: seat, last: s.last, line: s.line }; },
  move(s, seat, d) {
    if (s.turn !== seat) return { error: 'Nicht dran' };
    const col = d && Number.isInteger(d.col) ? d.col : -1;
    if (col < 0 || col >= C) return { error: 'Ungültige Spalte' };
    let row = -1;
    for (let r = R - 1; r >= 0; r--) if (!s.board[r * C + col]) { row = r; break; }
    if (row < 0) return { error: 'Spalte voll' };
    s.board[row * C + col] = seat; s.moves++; s.last = row * C + col;
    const line = win(s.board, row, col, seat);
    if (line) { s.line = line; return { end: seat === 1 ? 'p1' : 'p2', reason: 'Vier in einer Reihe' }; }
    if (s.moves === C * R) return { end: 'draw', reason: 'Brett voll' };
    s.turn = 3 - seat; return {};
  },
};
function win(b, r, c, p) {
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const cells = [[r, c]];
    for (const k of [1, -1]) { let rr = r + dr * k, cc = c + dc * k; while (rr >= 0 && rr < R && cc >= 0 && cc < C && b[rr * C + cc] === p) { cells.push([rr, cc]); rr += dr * k; cc += dc * k; } }
    if (cells.length >= 4) return cells.map(([a, b2]) => a * C + b2);
  }
  return null;
}
