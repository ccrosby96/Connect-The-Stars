import { useEffect, useState } from 'react'

type Health = { status: string; service: string }

export default function App() {
  const [apiStatus, setApiStatus] = useState('Checking API…')

  useEffect(() => {
    fetch('/api/health')
      .then((response) => {
        if (!response.ok) throw new Error('API unavailable')
        return response.json() as Promise<Health>
      })
      .then((health) => setApiStatus(`${health.service} is ${health.status}`))
      .catch(() => setApiStatus('API is unavailable'))
  }, [])

  return (
    <main className="page-shell">
      <div className="stars" aria-hidden="true">✦　·　✧　　 ·　✦　　✧</div>
      <section className="card">
        <div className="eyebrow"><span className="status-dot" /> MOVIE CONNECTIONS</div>
        <h1>Connect the <span>Stars</span></h1>
        <p className="intro">Find the shortest connection between two actors through the movies they share.</p>
        <div className="form-row">
          <label>
            <span>STARTING ACTOR</span>
            <input placeholder="e.g. Leonardo DiCaprio" disabled />
          </label>
          <div className="connector" aria-hidden="true">↔</div>
          <label>
            <span>DESTINATION ACTOR</span>
            <input placeholder="e.g. Hugh Jackman" disabled />
          </label>
        </div>
        <button disabled>Find the shortest path <span aria-hidden="true">→</span></button>
        <p className="coming-soon">Actor search is coming soon.</p>
      </section>
      <footer><span>ACTOR</span><i /> <span>MOVIE</span><i /> <span>ACTOR</span><i /> <span>MOVIE</span></footer>
      <div className="api-status">{apiStatus}</div>
    </main>
  )
}
