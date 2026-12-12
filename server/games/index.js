const games = [require('./connect4'), require('./ttt'), require('./word'), require('./bomb'), require('./sumo'),
  require('./nerve'), require('./foo'), require('./dare'), ...require('./augen'), require('./chaos'), ...require('./arena')];
module.exports = Object.fromEntries(games.map(g => [g.id, g]));
