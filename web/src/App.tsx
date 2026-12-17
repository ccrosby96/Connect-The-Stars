import { Fragment, useEffect, useState } from 'react'

type Health = { status: string; service: string }
type Actor = { id: number; name: string; profile_path?: string; profile_url?: string; movie_count?: number }
type Movie = { id: number; title: string; release_date?: string; poster_path?: string; poster_url?: string }
type PathConnection = {
  from_actor: Actor
  from_character_name?: string
  movie: Movie
  to_actor: Actor
  to_character_name?: string
}
type ShortestPath = {
  start_actor: Actor
  end_actor: Actor
  movie_hops: number
  connections: PathConnection[]
}

function Thumbnail({ src, kind }: { src?: string; kind: 'actor' | 'movie' }) {
  const [failedSrc, setFailedSrc] = useState<string>()
  return (
    <div className={`thumbnail thumbnail-${kind}`} aria-hidden="true">
      {src && failedSrc !== src ? (
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailedSrc(src)} />
      ) : (
        <span>{kind === 'actor' ? '★' : '▤'}</span>
      )}
    </div>
  )
}

function ActorNode({ actor }: { actor: Actor }) {
  return (
    <article className="path-node actor-node">
      <Thumbnail src={actor.profile_url} kind="actor" />
      <div className="node-details">
        <small>ACTOR</small>
        <strong>{actor.name}</strong>
      </div>
    </article>
  )
}

function MovieNode({ connection }: { connection: PathConnection }) {
  const { movie, from_actor, to_actor, from_character_name, to_character_name } = connection
  return (
    <article className="path-node movie-node">
      <Thumbnail src={movie.poster_url} kind="movie" />
      <div className="node-details">
        <small>MOVIE · {movie.release_date?.slice(0, 4) || 'YEAR UNKNOWN'}</small>
        <strong>{movie.title}</strong>
        {from_character_name && <span className="character-label">{from_actor.name} as {from_character_name}</span>}
        {to_character_name && <span className="character-label">{to_actor.name} as {to_character_name}</span>}
      </div>
    </article>
  )
}

function ActorPicker({
  label,
  selected,
  onSelect,
}: {
  label: string
  selected: Actor | null
  onSelect: (actor: Actor | null) => void
}) {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<Actor[]>([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const trimmed = query.trim()
    if (!open || trimmed.length < 2 || selected?.name === trimmed) {
      setSuggestions([])
      setLoading(false)
      setError('')
      return
    }

    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true)
      setError('')
      try {
        const response = await fetch(`/api/actors/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        })
        const body = await response.json()
        if (!response.ok) throw new Error(body.error ?? 'Actor search failed')
        setSuggestions(body.results as Actor[])
      } catch (searchError) {
        if (searchError instanceof DOMException && searchError.name === 'AbortError') return
        setError(searchError instanceof Error ? searchError.message : 'Actor search failed')
        setSuggestions([])
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 250)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, open, selected])

  function choose(actor: Actor) {
    setQuery(actor.name)
    setSuggestions([])
    setOpen(false)
    onSelect(actor)
  }

  return (
    <div className="actor-picker">
      <label className="actor-label">
        <span>{label}</span>
        <input
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open && suggestions.length > 0}
          placeholder="Search imported actors"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value)
            if (selected) onSelect(null)
            setOpen(true)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false)
          }}
        />
      </label>
      {open && query.trim().length >= 2 && (
        <div className="suggestions" role="listbox">
          {loading && <div className="suggestion-note">Searching imported actors…</div>}
          {!loading && error && <div className="suggestion-note error-text">{error}</div>}
          {!loading && !error && suggestions.length === 0 && (
            <div className="suggestion-note">No matching imported actors</div>
          )}
          {suggestions.map((actor) => (
            <button
              className="suggestion"
              key={actor.id}
              type="button"
              role="option"
              aria-selected={selected?.id === actor.id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(actor)}
            >
              <span>{actor.name}</span>
              <small>{actor.movie_count} {actor.movie_count === 1 ? 'movie' : 'movies'}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function App() {
  const [apiStatus, setApiStatus] = useState('Checking API…')
  const [startActor, setStartActor] = useState<Actor | null>(null)
  const [endActor, setEndActor] = useState<Actor | null>(null)
  const [path, setPath] = useState<ShortestPath | null>(null)
  const [pathError, setPathError] = useState('')
  const [loadingPath, setLoadingPath] = useState(false)

  useEffect(() => {
    fetch('/api/health')
      .then((response) => {
        if (!response.ok) throw new Error('API unavailable')
        return response.json() as Promise<Health>
      })
      .then((health) => setApiStatus(`${health.service} is ${health.status}`))
      .catch(() => setApiStatus('API is unavailable'))
  }, [])

  async function findPath(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!startActor || !endActor) return

    setLoadingPath(true)
    setPath(null)
    setPathError('')
    try {
      const query = new URLSearchParams({ from: String(startActor.id), to: String(endActor.id) })
      const response = await fetch(`/api/paths/shortest?${query}`)
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? 'Could not find a path')
      setPath(body as ShortestPath)
    } catch (error) {
      setPathError(error instanceof Error ? error.message : 'Could not find a path')
    } finally {
      setLoadingPath(false)
    }
  }

  function updateStart(actor: Actor | null) {
    setStartActor(actor)
    setPath(null)
    setPathError('')
  }

  function updateEnd(actor: Actor | null) {
    setEndActor(actor)
    setPath(null)
    setPathError('')
  }

  return (
    <main className="page-shell">
      <div className="stars" aria-hidden="true">✦　·　✧　　 ·　✦　　✧</div>
      <section className="card">
        <div className="eyebrow"><span className="status-dot" /> MOVIE CONNECTIONS</div>
        <h1>Connect the <span>Stars</span></h1>
        <p className="intro">Find the shortest connection between two actors through the movies they share.</p>

        <form onSubmit={findPath}>
          <div className="form-row">
            <ActorPicker label="STARTING ACTOR" selected={startActor} onSelect={updateStart} />
            <div className="connector" aria-hidden="true">↔</div>
            <ActorPicker label="DESTINATION ACTOR" selected={endActor} onSelect={updateEnd} />
          </div>
          <button className="find-button" disabled={!startActor || !endActor || loadingPath} type="submit">
            {loadingPath ? 'Finding shortest path…' : 'Find the shortest path'} <span aria-hidden="true">→</span>
          </button>
        </form>
        <p className="coming-soon">Search and paths use imported movie credits. Import more movies to expand the graph.</p>

        {pathError && <div className="message error-message" role="alert">{pathError}</div>}
        {path && (
          <section className="path-result" aria-live="polite">
            <div className="result-heading">
              <div className="eyebrow">SHORTEST PATH FOUND</div>
              <h2>{path.movie_hops} {path.movie_hops === 1 ? 'movie' : 'movies'} between actors</h2>
            </div>
            {path.connections.length === 0 ? (
              <ActorNode actor={path.start_actor} />
            ) : (
              <div className="path-chain">
                <ActorNode actor={path.start_actor} />
                {path.connections.map((connection, index) => (
                  <Fragment key={`${connection.movie.id}-${connection.to_actor.id}-${index}`}>
                    <div className="path-connector" aria-hidden="true"><span>↓</span></div>
                    <MovieNode connection={connection} />
                    <div className="path-connector" aria-hidden="true"><span>↓</span></div>
                    <ActorNode actor={connection.to_actor} />
                  </Fragment>
                ))}
              </div>
            )}
            <p className="coverage-note">Shortest route in the movies currently imported into this database.</p>
          </section>
        )}
      </section>
      <footer><span>ACTOR</span><i /> <span>MOVIE</span><i /> <span>ACTOR</span><i /> <span>MOVIE</span></footer>
      <div className="api-status">{apiStatus}</div>
    </main>
  )
}
