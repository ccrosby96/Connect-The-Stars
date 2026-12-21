import test from 'node:test'
import assert from 'node:assert/strict'
import { createGameStore, phase } from '../src/stores/gameStore.ts'
import { gameApi } from '../src/api/game.ts'

const first = { type: 'actor', id: 1, name: 'A' }
const last = { type: 'actor', id: 2, name: 'B' }
const node = { type: 'movie', id: 3, title: 'C' }
const win = { node, connections: [1,2].map(actorId => ({ actorId, movieId: 3, character: 'Test' })) }
const api = { shortest: async () => null, validate: async () => win }

test('one pending guess, win, optional comparison and undo', async () => {
  const get = createGameStore({ ...api, shortest: async () => ({ movie_hops: 1 }) }).getState
  get().startGame(first, last)
  get().revealComparison()
  assert.equal(get().revealed, false)
  const pending = get().submit(node)
  assert.equal(phase(get()), 'validating')
  const ignored = get().submit(node)
  assert.equal(await pending, 'won')
  assert.equal(await ignored, 'ignored')
  assert.equal(phase(get()), 'won')
  assert.equal(get().comparison.status, 'ready')
  get().revealComparison()
  assert.equal(get().revealed, true)
  get().undo()
  assert.equal(phase(get()), 'playing')
  assert.equal(get().revealed, false)
})

test('reset discards late guesses and comparisons even when transport ignores abort', async () => {
  const old = Promise.withResolvers()
  const move = Promise.withResolvers()
  let calls = 0
  const get = createGameStore({
    shortest: () => calls++ ? Promise.resolve(null) : old.promise,
    validate: () => move.promise,
  }).getState
  get().startGame(first, last)
  const pending = get().submit(node)
  get().reset()
  old.resolve({ movie_hops: 1 })
  move.resolve(win)
  assert.equal(await pending, 'ignored')
  assert.equal(get().comparison.status, 'unavailable')
  assert.equal(get().game.moves.length, 0)
  assert.equal(phase(get()), 'playing')
})

test('API failures and duplicate guesses do not count as misses', async () => {
  let calls = 0
  const get = createGameStore({
    shortest: async () => { throw Error('timeout') },
    validate: async () => {
      if (!calls++) throw Error('offline')
      return { node, connections: [] }
    },
  }).getState
  get().startGame(first, last)
  assert.equal(await get().submit(first), 'error')
  assert.equal(await get().submit(node), 'error')
  assert.equal(get().error, 'offline')
  assert.equal(get().game.misses, 0)
  assert.equal(await get().submit(node), 'miss')
  assert.equal(get().game.misses, 1)
  assert.equal(get().comparison.status, 'error')
  assert.equal(get().error, null)
})

test('recover from corrupt storage, replay saved game, clear on end', async () => {
  const storage = { raw: '{', getItem() { return this.raw }, setItem(_, v) { this.raw = v }, removeItem() { this.raw = null } }
  const get = createGameStore(api, storage).getState
  assert.equal(phase(get()), 'idle')
  get().startGame(first, last)
  const pending = get().submit(node)
  assert.equal(phase(createGameStore(api, storage).getState()), 'playing')
  await pending
  const restored = createGameStore(api, storage).getState
  assert.deepEqual(restored().game, get().game)
  restored().end()
  assert.equal(storage.raw, null)
  assert.equal(phase(restored()), 'idle')
})

test('API routes, search encoding, JSON submission and missing comparisons', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options])
    if (url.includes('/paths/')) return Response.json({ error: "No path" }, { status: 404 })
    return Response.json(options.method ? win : { results: [first] })
  })
  assert.deepEqual(await gameApi.searchActors('a'), [])
  await gameApi.searchActors(' A & B ')
  await gameApi.searchAll('Test')
  const get = createGameStore().getState
  get().startGame(first, last)
  assert.equal(await get().submit(node), 'won')
  assert.equal(get().comparison.status, 'unavailable')
  assert.deepEqual(calls.map(([url]) => url), ['/api/game/actors/search?q=A+%26+B', '/api/game/search?q=Test',
    '/api/game/paths/shortest?from=1&to=2', '/api/game/moves/movie'])
  assert.deepEqual(JSON.parse(calls[3][1].body), { movieId: 3, actorIds: [1,2] })
})
