import { useState } from 'react'
import type { Candidate } from '../game/engine'

export const label = (item: Candidate) => item.type === 'actor' ? item.name : item.title

export function Portrait({ item }: { item: Candidate }) {
  const [failed, setFailed] = useState(false)
  const path = item.type === 'actor' ? item.profilePath : item.posterPath
  return <span className={'portrait ' + item.type}>
    {path && !failed
      ? <img src={'https://image.tmdb.org/t/p/w185' + path} alt="" onError={() => setFailed(true)} />
      : <span aria-hidden="true">{label(item).split(' ').map(word => word[0]).slice(0, 2).join('')}</span>}
  </span>
}
