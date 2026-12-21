import test from 'node:test'
import assert from 'node:assert/strict'
import { comparisonBoard, comparisonTitle, movieCount } from '../src/game/comparison.ts'
import { createGameStore } from '../src/stores/gameStore.ts'

const actor = id => ({ id, name: 'Actor '+id, type: 'actor' })
const hop = id => ({ from_actor: actor(id), to_actor: actor(id+1),
  movie: { id, title: 'Movie '+id }, from_character_name: 'Pilot', to_character_name: 'Captain' })

test('catalog boards keep the full ordered path and character labels', () => {
  for (const hops of [1, 2, 4]) {
    const board = comparisonBoard({ start_actor: actor(1), end_actor: actor(hops+1),
      movie_hops: hops, connections: Array.from({ length: hops }, (_, i) => hop(i+1)) })
    assert.equal(board.result.movieHops, hops)
    assert.equal(board.result.path.at(-1), 'actor:'+(hops+1))
    assert.equal(board.edges['actor:2-movie:1'].character, 'Captain')
  }
})

test('comparison handles ties and better live scores', () => {
  assert.match(comparisonTitle(2,2), /matched/)
  assert.match(comparisonTitle(1,2), /shorter/)
  assert.equal(movieCount(1),'1 movie')
  assert.equal(movieCount(2),'2 movies')
})

test('comparison failures stay optional and leave the winning game intact', async () => {
  for (const status of ['error','unavailable']) {
    const node = {type:'movie',id:1,title:'Test'}
    const get = createGameStore({
      shortest: async () => { if (status==='error') throw Error(); return null },
      validate: async () => ({ node, connections:[1,2].map(actorId=>({actorId,movieId:1,character:''})) }),
    }).getState
    get().startGame(actor(1), actor(2))
    await get().submit(node)
    const original = get().game
    assert.equal(get().revealed,false)
    get().revealComparison()
    assert.equal(get().comparison.status,status)
    get().hideComparison()
    assert.equal(get().game,original)
    assert.equal(get().revealed,false)
  }
})
