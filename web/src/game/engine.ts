export type Actor = { type: 'actor'; id: number; name: string; profilePath?: string }
export type Movie = { type: 'movie'; id: number; title: string; releaseDate?: string; posterPath?: string }
export type Candidate = Actor | Movie
export type Connection = { actorId: number; movieId: number; character: string }
export type MoveResponse = { node: Candidate; connections: readonly Connection[] }

export type NodeId = `${Candidate['type']}:${number}`
type EdgeId = `actor:${number}-movie:${number}`
type Move = { nodeId: NodeId; edgeIds: readonly EdgeId[] }

export type Game = {
  start: NodeId
  end: NodeId
  nodes: Readonly<Partial<Record<NodeId, Candidate>>>
  edges: Readonly<Partial<Record<EdgeId, Connection>>>
  moves: readonly Move[]
  misses: number
  result: { path: NodeId[]; movieHops: number } | null
}

export function nodeId(node: Candidate): NodeId {
  if (!Number.isSafeInteger(node.id) || node.id <= 0) throw new Error('Invalid TMDB ID')
  return `${node.type}:${node.id}`
}

export function startGame(first: Actor, last: Actor): Game {
  const start = nodeId(first)
  const end = nodeId(last)
  if (start === end) throw new Error('Choose two different actors')
  return {
    start, end, nodes: { [start]: first, [end]: last },
    edges: {}, moves: [], misses: 0, result: null,
  }
}

function checkCandidate(game: Game, candidate: Candidate) {
  if (game.result) throw new Error('Game already won')
  if (game.nodes[nodeId(candidate)]) throw new Error('Already on the board')
}

export function prepareMove(game: Game, candidate: Candidate) {
  checkCandidate(game, candidate)
  const ids = Object.values(game.nodes).flatMap(node =>
    node && node.type !== candidate.type ? [node.id] : [])
  return candidate.type === 'movie'
    ? { route: '/api/game/moves/movie', body: { movieId: candidate.id, actorIds: ids } }
    : { route: '/api/game/moves/actor', body: { actorId: candidate.id, movieIds: ids } }
}

// Traverse both directions. Every pair of edges on an actor-to-actor path is one movie.
function findResult({ start, end, edges }: Game): Game['result'] {
  const neighbors = new Map<NodeId, NodeId[]>()
  function link(from: NodeId, to: NodeId) {
    const list = neighbors.get(from) ?? []
    list.push(to)
    neighbors.set(from, list)
  }
  for (const edge of Object.values(edges)) {
    if (!edge) continue
    const actor: NodeId = `actor:${edge.actorId}`
    const movie: NodeId = `movie:${edge.movieId}`
    link(actor, movie)
    link(movie, actor)
  }

  const queue = [start]
  const parent = new Map<NodeId, NodeId>([[start, start]])
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]
    if (current === end) {
      const path = [end]
      while (path[path.length - 1] !== start) path.push(parent.get(path[path.length - 1])!)
      return { path: path.reverse(), movieHops: (path.length - 1) / 2 }
    }
    for (const next of neighbors.get(current) ?? []) {
      if (parent.has(next)) continue
      parent.set(next, current)
      queue.push(next)
    }
  }
  return null
}

export function applyMove(game: Game, candidate: Candidate, response: MoveResponse): Game {
  checkCandidate(game, candidate)
  const id = nodeId(candidate)
  if (nodeId(response.node) !== id) throw new Error('Unexpected move response')
  if (!response.connections.length) return { ...game, misses: game.misses + 1 }

  const edges = { ...game.edges }
  const edgeIds: EdgeId[] = []
  for (const edge of response.connections) {
    const actor: NodeId = `actor:${edge.actorId}`
    const movie: NodeId = `movie:${edge.movieId}`
    if (!(actor === id && game.nodes[movie]) && !(movie === id && game.nodes[actor])) {
      throw new Error('Connection does not join the candidate to the board')
    }
    const key: EdgeId = `actor:${edge.actorId}-movie:${edge.movieId}`
    if (edges[key]) continue
    edges[key] = edge
    edgeIds.push(key)
  }
  const next = {
    ...game, edges, nodes: { ...game.nodes, [id]: response.node },
    moves: [...game.moves, { nodeId: id, edgeIds }],
  }
  return { ...next, result: findResult(next) }
}

export function undoMove(game: Game): Game {
  const last = game.moves[game.moves.length - 1]
  if (!last) return game
  const nodes = { ...game.nodes }
  const edges = { ...game.edges }
  delete nodes[last.nodeId]
  for (const key of last.edgeIds) delete edges[key]
  // Play stops at the first connection, so every prior board is disconnected.
  return { ...game, nodes, edges, moves: game.moves.slice(0, -1), result: null }
}
