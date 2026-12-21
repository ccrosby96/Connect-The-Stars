import test from 'node:test'
import assert from 'node:assert/strict'
import { startGame, prepareMove, applyMove, undoMove } from '../src/game/engine.ts'

const actor = id => ({ type: 'actor', id, name: 'Actor ' + id })
const movie = id => ({ type: 'movie', id, title: 'Movie ' + id })
const board = () => startGame(actor(1), actor(2))
const edge = (actorId, movieId) => ({ actorId, movieId, character: 'Pilot' })
function play(game, node, ...ids) {
  const connections = ids.map(id => node.type === 'movie' ? edge(id, node.id) : edge(node.id, id))
  return applyMove(game, node, { node, connections })
}

test('distinct starting actors and namespaced movie IDs', () => {
  assert.throws(() => startGame(actor(1), actor(1)))
  assert.throws(() => startGame(actor(0), actor(2)))
  const g = board()
  assert.equal(undoMove(g), g)
  assert.throws(() => prepareMove(g, actor(1)))
  assert.deepEqual(prepareMove(g, movie(1)), {
    route: '/api/game/moves/movie', body: { movieId: 1, actorIds: [1, 2] },
  })
  const next = play(g, movie(1), 1)
  assert.ok(next.nodes['movie:1'] && next.nodes['actor:1'])
  assert.equal(next.edges['actor:1-movie:1'].character, 'Pilot')
  assert.throws(() => play(next, movie(1), 2))
})

test('a movie bridges both actors, records each edge once and can be undone', () => {
  const g = board()
  const win = play(g, movie(7), 2, 1, 2)
  assert.equal(Object.keys(win.edges).length, 2)
  assert.deepEqual(win.result, { path: ['actor:1','movie:7','actor:2'], movieHops: 1 })
  assert.throws(() => prepareMove(win, movie(8)))
  assert.deepEqual(undoMove(win), board())
  assert.deepEqual(g, board())
})

test('actor guess includes both sides and scores two movies', () => {
  const g = play(play(board(), movie(8), 2), movie(9), 1)
  assert.deepEqual(prepareMove(g, actor(3)), {
    route: '/api/game/moves/actor', body: { actorId: 3, movieIds: [8,9] },
  })
  const win = play(g, actor(3), 8, 9)
  assert.deepEqual(win.result, { path: ['actor:1','movie:9','actor:3','movie:8','actor:2'], movieHops: 2 })
  assert.deepEqual(undoMove(win), g)
})

test('cycles and dead ends do not increase the shortest winning score', () => {
  let g = play(board(), movie(10), 1)
  g = play(g, actor(3), 10)
  g = play(g, movie(11), 1, 3)
  g = play(g, movie(12), 3)
  g = play(g, actor(4), 12)
  g = play(g, movie(13), 2)
  assert.equal(g.result, null)
  const win = play(g, actor(5), 12, 10, 13)
  assert.deepEqual(win.result.path, ['actor:1','movie:10','actor:5','movie:13','actor:2'])
  assert.equal(win.result.movieHops, 2)
})

test('misses leave the graph and successful history intact', () => {
  const g = play(board(), movie(3), 2)
  const missed = play(g, actor(4))
  assert.deepEqual(missed, { ...g, misses: 1 })
  assert.deepEqual(undoMove(missed), { ...board(), misses: 1 })
})

test('reject mismatched candidates and invalid edges atomically', () => {
  const g = board()
  assert.throws(() => applyMove(g, movie(3), { node: actor(3), connections: [] }))
  assert.throws(() => play(g, movie(3), 1, 99))
  assert.throws(() => applyMove(g, movie(3), { node: movie(3), connections: [edge(1,4)] }))
  assert.deepEqual(g, board())
})
