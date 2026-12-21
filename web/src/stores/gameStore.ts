import { create } from 'zustand'
import { gameApi, type ShortestPath } from '../api/game.ts'
import { applyMove, prepareMove, startGame, undoMove, type Actor, type Candidate, type Game } from '../game/engine.ts'
import { restoreSession, saveSession } from './session.ts'

type Comparison =
  | { status: 'idle' | 'loading' | 'unavailable' | 'error' }
  | { status: 'ready'; path: ShortestPath }

type State = {
  game: Game | null
  pending: Candidate | null
  error: string | null
  comparison: Comparison
  revealed: boolean
  startGame(first: Actor, last: Actor): void
  submit(candidate: Candidate): Promise<'ignored' | 'miss' | 'added' | 'won' | 'error'>
  undo(): void
  reset(): void
  end(): void
  revealComparison(): void
  hideComparison(): void
}

export function phase({ game, pending }: State) {
  return !game ? 'idle' : pending ? 'validating' : game.result ? 'won' : 'playing'
}

function endpoints(game: Game): [Actor, Actor] {
  return [game.nodes[game.start] as Actor, game.nodes[game.end] as Actor]
}

export function createGameStore(api = gameApi, storage?: Storage) {
  let restored: Game | null = null
  try {
    if (storage) restored = restoreSession(storage)
  } catch { /* Corrupt or inaccessible storage must not prevent a new game. */ }

  // All requests in a round share one cancellation boundary, including resets.
  let round = new AbortController()
  async function compare(game: Game, signal: AbortSignal) {
    const [first, last] = endpoints(game)
    try {
      const path = await api.shortest(first.id, last.id, signal)
      if (!signal.aborted) store.setState({ comparison: path ? { status: 'ready', path } : { status: 'unavailable' } })
    } catch {
      if (!signal.aborted) store.setState({ comparison: { status: 'error' } })
    }
  }

  const store = create<State>((set, get) => ({
    game: restored, pending: null, error: null, revealed: false,
    comparison: { status: restored ? 'loading' : 'idle' },

    startGame(first, last) {
      const game = startGame(first, last)
      round.abort()
      round = new AbortController()
      set({ game, pending: null, error: null, revealed: false, comparison: { status: 'loading' } })
      void compare(game, round.signal)
    },

    async submit(candidate) {
      const { game, pending } = get()
      if (!game || pending || game.result) return 'ignored'
      const { signal } = round
      try {
        const request = prepareMove(game, candidate)
        set({ pending: candidate, error: null })
        const response = await api.validate(request, signal)
        if (signal.aborted) return 'ignored'
        const next = applyMove(game, candidate, response)
        set({ game: next, pending: null })
        return next.result ? 'won' : response.connections.length ? 'added' : 'miss'
      } catch (error) {
        if (signal.aborted) return 'ignored'
        set({ pending: null, error: error instanceof Error ? error.message : 'Could not validate guess' })
        return 'error'
      }
    },

    undo() {
      const { game, pending } = get()
      if (game && !pending) set({ game: undoMove(game), error: null, revealed: false })
    },
    reset() {
      const { game } = get()
      if (game) get().startGame(...endpoints(game))
    },
    end() {
      round.abort()
      set({ game: null, pending: null, error: null, revealed: false, comparison: { status: 'idle' } })
    },
    hideComparison() {
      set({ revealed: false })
    },
    revealComparison() {
      if (get().game?.result) set({ revealed: true })
    },
  }))

  if (storage) store.subscribe(({ game }, previous) => {
    if (game === previous.game) return
    try { saveSession(storage, game) } catch { /* Keep playing if storage is full or disabled. */ }
  })
  if (restored) void compare(restored, round.signal)
  return store
}

function browserStorage() {
  try { return window.localStorage } catch { return undefined }
}

export const useGameStore = createGameStore(gameApi, browserStorage())
