import { comparisonBoard, comparisonTitle, movieCount } from '../game/comparison'
import './comparison.css'
import { sounds } from '../audio/sounds'
import { AudioControls } from './AudioControls'
import { Portrait, label } from './Portrait'
import GameBoard from './GameBoard'
import { useMemo, useEffect, useId, useRef, useState } from 'react'
import { gameApi } from '../api/game'
import { nodeId, type Actor, type Candidate } from '../game/engine'
import { useGameStore } from '../stores/gameStore'
import './game-screen.css'

type SearchProps = {
  title: string
  exclude: string[]
  choose: (item: Candidate) => void
  universal?: boolean
  busy?: boolean
}

function Search({ title, exclude, choose, universal, busy }: SearchProps) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<Candidate[]>([])
  const [note, setNote] = useState('')
  const [index, setIndex] = useState(0)
  const visible = open && Array.from(query.trim()).length >= 2
  const options = results.filter(item => !exclude.includes(nodeId(item)))

  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const search = universal ? gameApi.searchAll : gameApi.searchActors
        const items = await search(query, controller.signal)
        if (controller.signal.aborted) return
        setResults(items)
        setNote(items.length ? '' : 'No matches. Try another spelling.')
      } catch {
        if (!controller.signal.aborted) setNote('Search unavailable. Try again.')
      }
    }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, visible, universal])

  function update(value: string) {
    setQuery(value)
    setResults([])
    setIndex(0)
    setNote('Searching…')
    setOpen(true)
  }
  function select(item: Candidate) {
    if (busy) return
    update('')
    setOpen(false)
    choose(item)
  }

  return <div className={'lookup' + (universal ? ' universal' : '')}>
    <label htmlFor={id}>{title}</label>
    <div className="lookup-field">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
      <input id={id} role="combobox" autoComplete="off" aria-autocomplete="list" value={query}
        placeholder={universal ? 'Search actors or movies…' : 'Search actors…'}
        readOnly={busy} aria-expanded={visible} aria-controls={visible ? id+'-list' : undefined}
        aria-activedescendant={visible && options[index] ? id+'-'+index : undefined}
        onFocus={() => update(query)} onClick={() => { if (!open) update(query) }}
        onChange={e => update(e.target.value)} onBlur={() => setOpen(false)}
        onKeyDown={e => {
          if (e.key === 'Escape') setOpen(false)
          if (!visible || !options.length) return
          if (e.key === 'Enter' && options[index]) { e.preventDefault(); select(options[index]) }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const next = (index + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length
            setIndex(next)
            document.getElementById(id+'-'+next)?.scrollIntoView({ block: 'nearest' })
          }
        }} />
    </div>
    {visible && <div className="matches" id={id+'-list'} role="listbox" aria-label={title}>
      {!options.length && <div role="status">{note || (universal ? 'Already on the board' : 'Choose a different actor')}</div>}
      {options.map((item, i) => <div role="option" id={id+'-'+i} key={nodeId(item)}
        aria-selected={i === index} onMouseMove={() => setIndex(i)}
        onMouseDown={e => e.preventDefault()} onClick={() => select(item)}>
        <Portrait item={item} />{label(item)}{item.type === 'movie' && ' · ' + (item.releaseDate?.slice(0,4) || 'Movie')}
      </div>)}
    </div>}
  </div>
}

export default function GameScreen() {
  const { game, startGame, end, submit, pending, error, undo, comparison, revealed, revealComparison, hideComparison } = useGameStore()
  const [pair, setPair] = useState<(Actor | null)[]>([null, null])
  const [feedback, setFeedback] = useState('')
  const [playingVictory, setPlayingVictory] = useState(false)
  const celebrating = !!game?.result && playingVictory
  useEffect(() => {
    if (!celebrating) return
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const finish = () => setPlayingVictory(false)
    const skip = (e: KeyboardEvent) => { if (e.key === 'Escape') { sounds.silence(); finish() } }
    const timer = window.setTimeout(finish, 3000)
    if (motion.matches) finish()
    motion.addEventListener('change', finish)
    window.addEventListener('keydown', skip)
    return () => {
      clearTimeout(timer)
      motion.removeEventListener('change', finish)
      window.removeEventListener('keydown', skip)
    }
  }, [celebrating])
  const catalog = useMemo(() => {
    if (!revealed || comparison.status !== 'ready') return null
    return comparisonBoard(comparison.path)
  }, [revealed, comparison])
  useEffect(() => {
    if (!revealed) return
    const back = (event: KeyboardEvent) => { if (event.key === 'Escape') hideComparison() }
    window.addEventListener('keydown', back)
    return () => window.removeEventListener('keydown', back)
  }, [revealed, hideComparison])
  const screen = useRef<HTMLElement>(null)
  const actors = pair
  const ready = pair[0] && pair[1] && pair[0].id !== pair[1].id
  function change(i: number, actor: Actor | null) {
    if (actor) sounds.select(i)
    setPair(pair.map((value, j) => j === i ? actor : value))
    requestAnimationFrame(() => screen.current?.querySelector<HTMLElement>(
      actor ? '.lookup input, .start-round:enabled' : '#slot-' + i + ' input'
    )?.focus())
  }
  return <main onPointerDownCapture={sounds.unlock} onKeyDownCapture={sounds.unlock} ref={screen} className={'game-screen' + (game ? ' playing' : '') + (celebrating ? ' celebrating' : '')}>
    <AudioControls />
    <header>
      <svg viewBox="0 0 160 70" aria-hidden="true">
        <polyline points="9,19 43,58 106,41 149,9" fill="none" stroke="currentColor" strokeWidth="1.4"/>
        {[[9,19],[43,58],[106,41],[149,9]].map(([x,y]) =>
          <path key={x} transform={`translate(${x} ${y})`} fill="currentColor" d="M0 -9 2 -2 9 0 2 2 0 9 -2 2 -9 0 -2 -2Z"/>)}
      </svg>
      <h1>Connect the Stars</h1>
      {!game && <p>Choose two actors to connect.</p>}
    </header>
    {game ? <>
      <div className={catalog ? "parked-board" : undefined}><GameBoard game={game} celebrating={celebrating} /></div>
      {catalog && <div className="catalog-board"><GameBoard game={catalog} celebrating={false} /></div>}
    </> : <div className="slots">
      {actors.map((actor, i) => <div className="slot" key={i} id={'slot-'+i}>
        {actor ? <div className="chosen">
          <Portrait key={actor.id} item={actor} /><strong>{label(actor)}</strong>
          {!game && <button onClick={() => change(i,null)} aria-label={'Change '+label(actor)}>Change</button>}
        </div> : <Search title={i ? 'Ending actor' : 'Starting actor'} exclude={pair.flatMap(a => a ? [nodeId(a)] : [])}
          choose={a => { if (a.type === 'actor') change(i,a) }} />}
      </div>)}
    </div>}
    {!game ? <button className="start-round" disabled={!ready} onClick={() => {
      if (pair[0] && pair[1]) {
        sounds.start()
        startGame(pair[0], pair[1])
        requestAnimationFrame(() => screen.current?.querySelector('input')?.focus())
      }
    }}>Start Game</button> : <>
      <nav>
        <button disabled={revealed || !!pending || !game.moves.length} onClick={() => { setPlayingVictory(false); sounds.undo(); undo(); setFeedback('') }}>Undo</button>
        <button onClick={() => { setPlayingVictory(false); sounds.silence(); end(); setPair([null,null]); setFeedback('') }}>New game</button>
      </nav>
      <section className="guess-bar">
        {game.result ? celebrating
          ? null
          : revealed ? <div className="comparison-panel">
              <div role="status">
                {comparison.status === 'ready' ? <>
                  <strong>{comparisonTitle(game.result.movieHops, comparison.path.movie_hops)}</strong>
                  <div>Yours · {movieCount(game.result.movieHops)} <span>Catalog · {movieCount(comparison.path.movie_hops)}</span></div>
                </> : comparison.status === 'unavailable' ? 'No path found in the imported catalog.'
                  : comparison.status === 'error' ? 'Couldn’t load the catalog path.'
                  : 'Finding the shortest path…'}
              </div>
              <button autoFocus onClick={hideComparison}>← Your constellation</button>
            </div>
          : <div className="victory">
              <div role="status">Connected in {movieCount(game.result.movieHops)}</div>
              <button onClick={() => setPlayingVictory(true)}>Replay</button>
              <button onClick={revealComparison}>Compare paths</button>
            </div>
          : <div role="status">{pending ? 'Checking…' : error || feedback}</div>}
        {!game.result && <Search title="Search actors or movies" universal busy={!!pending} exclude={Object.keys(game.nodes)}
          choose={async item => {
            const outcome = await submit(item)
            if (outcome === 'miss') sounds.miss()
            if (outcome === 'won' && !matchMedia('(prefers-reduced-motion: reduce)').matches) setPlayingVictory(true)
            if (outcome === 'added' || outcome === 'miss') setFeedback(label(item) + (outcome === 'added' ? ' added' : ' has no connections'))
          }} />}
      </section>
    </>}
  </main>
}
