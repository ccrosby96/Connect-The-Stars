import { useEffect, useState } from 'react'
import { sounds } from '../audio/sounds'
import './audio.css'

export function AudioControls() {
  const [prefs, setPrefs] = useState(sounds.preferences)
  useEffect(() => {
    document.addEventListener('visibilitychange', sounds.visibility)
    return () => document.removeEventListener('visibilitychange', sounds.visibility)
  }, [])
  function toggle(key: keyof typeof prefs) {
    const next = { ...prefs, [key]: !prefs[key] }
    if (key === 'ambient' && next.ambient) next.muted = false
    sounds.configure(next)
    setPrefs(next)
    if (!next.muted && key === 'muted') sounds.select(0)
  }
  const mute = prefs.muted ? 'Unmute sound' : 'Mute sound'
  const ambient = prefs.ambient ? 'Turn off ambient music' : 'Turn on ambient music'
  return <div className="audio-controls">
    <button aria-label={mute} title={mute} onClick={() => toggle('muted')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z" />
        <path d={prefs.muted ? 'M16 10l5 5m0-5-5 5' : 'M16 9q3 3 0 6m3-9q6 6 0 12'} /></svg>
    </button>
    <button aria-label={ambient} title={ambient} aria-pressed={prefs.ambient} onClick={() => toggle('ambient')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17V6l11-2v11M9 10l11-2"/>
        <ellipse cx="6" cy="17" rx="3" ry="2.5"/><ellipse cx="17" cy="15" rx="3" ry="2.5"/></svg>
    </button>
  </div>
}
