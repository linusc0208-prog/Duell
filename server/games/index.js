const games = [require('./connect4'), require('./ttt'), require('./word'), require('./bomb'), require('./sumo')];
module.exports = Object.fromEntries(games.map(g => [g.id, g]));
