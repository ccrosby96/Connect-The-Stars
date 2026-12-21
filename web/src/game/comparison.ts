import type { ShortestPath } from '../api/game.ts'
import { applyMove, startGame, type Actor, type Movie } from './engine.ts'

function actor(person: ShortestPath['start_actor']): Actor {
  return { type: 'actor', id: person.id, name: person.name, profilePath: person.profile_path }
}

// Reconstruct a separate board from the ordered catalog credits. The last
// movie joins the destination actor already present on the board.
export function comparisonBoard(path: ShortestPath) {
  let board = startGame(actor(path.start_actor), actor(path.end_actor))
  for (const hop of path.connections) {
    const movie: Movie = {
      type: 'movie', id: hop.movie.id, title: hop.movie.title,
      posterPath: hop.movie.poster_path, releaseDate: hop.movie.release_date,
    }
    const from = { actorId: hop.from_actor.id, movieId: movie.id, character: hop.from_character_name ?? '' }
    const to = { actorId: hop.to_actor.id, movieId: movie.id, character: hop.to_character_name ?? '' }
    const final = hop.to_actor.id === path.end_actor.id
    board = applyMove(board, movie, { node: movie, connections: final ? [from, to] : [from] })
    if (!final) {
      const next = actor(hop.to_actor)
      board = applyMove(board, next, { node: next, connections: [to] })
    }
  }
  return board
}

export const movieCount = (n: number) => n + (n === 1 ? ' movie' : ' movies')

export function comparisonTitle(yours: number, catalog: number) {
  if (yours === catalog) return 'You matched the catalog’s shortest path'
  if (yours < catalog) return 'You found a shorter path than the catalog'
  return 'Shortest known path'
}
