import { applyMove, startGame, type Actor, type Game, type MoveResponse } from '../game/engine.ts'

type Session = { first: Actor; last: Actor; moves: MoveResponse[]; misses: number }
const key = 'connect-the-stars:game:v1'

// Store only committed moves. Replay rebuilds derived edges, history and winning path.
export function saveSession(storage: Storage, game: Game | null) {
  if (!game) return storage.removeItem(key)
  storage.setItem(key, JSON.stringify({
    first: game.nodes[game.start],
    last: game.nodes[game.end],
    misses: game.misses,
    moves: game.moves.map(({ nodeId, edgeIds }) => ({
      node: game.nodes[nodeId], connections: edgeIds.map(id => game.edges[id]),
    })),
  }))
}

export function restoreSession(storage: Storage): Game | null {
  const raw = storage.getItem(key)
  if (!raw) return null
  const { first, last, moves, misses }: Session = JSON.parse(raw)
  if (first.type !== 'actor' || last.type !== 'actor' || !Array.isArray(moves)
    || !Number.isSafeInteger(misses) || misses < 0) return null
  let game = startGame(first, last)
  for (const move of moves) {
    if (!Array.isArray(move.connections) || !move.connections.length) return null
    game = applyMove(game, move.node, move)
  }
  return { ...game, misses }
}
