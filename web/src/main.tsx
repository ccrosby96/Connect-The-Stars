import GameScreen from './components/GameScreen'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { Starfield } from './components/Starfield'
import App from './App'
import './style.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Starfield />
    {location.pathname === '/shortest-path' ? <App /> : <GameScreen />}
  </React.StrictMode>,
)
