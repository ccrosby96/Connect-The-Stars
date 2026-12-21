import type { Actor, Candidate, MoveResponse, prepareMove } from '../game/engine.ts'

type PathActor = { id: number; name: string; profile_path?: string; profile_url?: string }
export type ShortestPath = {
  start_actor: PathActor
  end_actor: PathActor
  movie_hops: number
  connections: {
    from_actor: PathActor
    from_character_name?: string
    movie: { id: number; title: string; release_date?: string; poster_path?: string; poster_url?: string }
    to_actor: PathActor
    to_character_name?: string
  }[]
}

async function read<T>(response: Response): Promise<T> {
  const body = await response.json()
  if (!response.ok) throw new Error(body.error ?? 'Game request failed')
  return body
}

async function search<T extends Candidate>(route: string, query: string, signal?: AbortSignal) {
  const q = query.trim()
  if (Array.from(q).length < 2) return []
  const response = await fetch(route + '?' + new URLSearchParams({ q }), { signal })
  return (await read<{ results: T[] }>(response)).results
}

export const gameApi = {
  searchActors: (q: string, signal?: AbortSignal) => search<Actor>('/api/game/actors/search', q, signal),
  searchAll: (q: string, signal?: AbortSignal) => search<Candidate>('/api/game/search', q, signal),

  async validate({ route, body }: ReturnType<typeof prepareMove>, signal: AbortSignal) {
    const response = await fetch(route, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal,
    })
    return read<MoveResponse>(response)
  },

  async shortest(from: number, to: number, signal: AbortSignal) {
    const response = await fetch(`/api/game/paths/shortest?from=${from}&to=${to}`, { signal })
    if (response.status === 404 && response.headers.get("content-type")?.includes("application/json")) return null
    return read<ShortestPath>(response)
  },
}
