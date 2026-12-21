import test from 'node:test'
import assert from 'node:assert/strict'
import { startGame, applyMove } from '../src/game/engine.ts'
import { layout } from '../src/components/layout.ts'

test('force layout keeps origins, pinned movies and edge membership through a win', () => {
  const actor = id => ({ type: 'actor', id, name: String(id) })
  let game = startGame(actor(1),actor(2))
  for (const id of [1,2]) {
    const node = { type: 'movie', id, title: String(id) }
    game = applyMove(game,node,{node,connections:[{actorId:id,movieId:id,character:''}]})
  }
  game = applyMove(game,actor(3),{node:actor(3), connections:[1,2].map(movieId=>({actorId:3,movieId,character:''}))})
  const {points,links} = layout(game,1200,800,new Map([['movie:1',{x:404,y:200}]]),new Set(['movie:1']))
  assert.deepEqual(points.slice(0,3).map(p=>[p.x,p.y]),[[300,400],[900,400],[404,200]])
  assert.deepEqual(links.map(l=>l.target.side),[0,1,0,1])
  assert.equal(points[4].degree,2)
  assert.ok(points.every(p=>Number.isFinite(p.x+p.y)))
})
