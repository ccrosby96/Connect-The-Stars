import { melody } from './score.ts'

function preference(key: string) {
  try { return localStorage.getItem('cts:' + key) === 'on' } catch { return false }
}

let ctx: AudioContext | undefined
let effects: GainNode | undefined
let ambience: GainNode | undefined
let muted = preference('muted')
let ambient = preference('ambient')

function fade(bus: GainNode) {
  const now = bus.context.currentTime
  bus.gain.setTargetAtTime(0, now, .012)
  window.setTimeout(() => bus.disconnect(), 120)
}

// Disconnect the entire scheduled phrase, including notes that haven't started.
function silence() {
  if (effects) fade(effects)
  effects = undefined
}

function updateAmbience() {
  if (ambience) fade(ambience)
  ambience = undefined
  if (!ctx || muted || !ambient || document.hidden) return
  const audio = ctx
  const bus = audio.createGain()
  ambience = bus
  bus.gain.value = 0
  bus.gain.setTargetAtTime(.016, audio.currentTime, .8)
  bus.connect(audio.destination)
  const sources = [130.81, 196, 261.85, 329.63].map((hz, i) => {
    const osc = audio.createOscillator()
    osc.frequency.value = hz
    const level = audio.createGain()
    level.gain.value = .65
    const wave = audio.createOscillator()
    wave.frequency.value = .04 + i * .013
    const depth = audio.createGain()
    depth.gain.value = .32
    wave.connect(depth).connect(level.gain)
    osc.connect(level).connect(bus)
    wave.start()
    osc.start()
    return [osc, wave]
  })
  stopDrone = () => sources.flat().forEach(source => source.stop(audio.currentTime + .1))
}
let stopDrone = () => {}
function refresh() {
  stopDrone()
  stopDrone = () => {}
  updateAmbience()
}

// Called synchronously by a pointer or keyboard gesture, before API requests.
function unlock() {
  if (muted || !window.AudioContext) return
  try {
    if (!ctx) {
      ctx = new AudioContext()
      refresh()
    }
    if (ctx.state !== 'running') void ctx.resume().catch(() => {})
  } catch { /* Audio is optional on restricted devices. */ }
}

function phrase() {
  if (!ctx || muted || document.hidden) return
  const audio = ctx
  const bus = effects ??= audio.createGain()
  bus.connect(audio.destination)
  const start = audio.currentTime + .015
  return (hz: number, offset = 0, pan = 0, volume = .07, length = .85, attack = .015) => {
    const at = start + offset
    const stereo = audio.createStereoPanner()
    stereo.pan.value = Math.max(-.65, Math.min(.65, pan))
    stereo.connect(bus)
    // Fundamental, glassy overtone and a quiet delayed reflection.
    for (const [ratio, amplitude, delay] of [[1, 1, 0], [2.005, .18, 0], [1, .12, .12]]) {
      const osc = audio.createOscillator()
      const envelope = audio.createGain()
      osc.frequency.value = hz * ratio
      const t = at + delay
      envelope.gain.setValueAtTime(0, t)
      envelope.gain.linearRampToValueAtTime(volume * amplitude, t + attack)
      envelope.gain.exponentialRampToValueAtTime(.00001, t + length)
      osc.connect(envelope).connect(stereo)
      osc.start(t)
      osc.stop(t + length)
    }
  }
}

export const sounds = {
  unlock, silence,
  preferences: () => ({ muted, ambient }),
  configure(next: { muted: boolean; ambient: boolean }) {
    muted = next.muted
    ambient = next.ambient
    try {
      localStorage.setItem('cts:muted', muted ? 'on' : 'off')
      localStorage.setItem('cts:ambient', ambient ? 'on' : 'off')
    } catch { /* Keep the settings in memory. */ }
    if (muted) silence()
    if (ctx) refresh()
    unlock()
  },
  visibility() {
    if (document.hidden) silence()
    refresh()
  },
  select(side: number) { phrase()?.(side ? 659.25 : 523.25, 0, side ? .35 : -.35) },
  start() {
    const note = phrase()
    ;[196, 293.66, 392].forEach((hz, i) => note?.(hz, i * .08, (i-1)*.3, .046, 1.6, .24))
  },
  added(actor: boolean, pan: number, connections: number) {
    const note = phrase()
    const hz = actor ? 523.25 : 329.63
    note?.(hz, 0, pan)
    for (let i = 0; i < Math.min(connections, 3); i++) note?.(hz * (1.5 + i * .5), .12 + i*.085, pan, .026)
  },
  miss() {
    const note = phrase()
    note?.(293.66, 0, 0, .042, .38)
    note?.(220, .11, 0, .037, .42)
  },
  undo() {
    silence()
    phrase()?.(392, 0, 0, .055, .33, .22)
  },
  victory(pans: number[], instant = false) {
    silence()
    const note = phrase()
    if (!note) return
    const notes = melody(pans.length)
    if (!instant) notes.forEach(({ time, hz }, i) => note(hz, time, pans[i], .09 / Math.sqrt(Math.max(1, pans.length / 8))))
    const finish = instant ? 0 : notes[notes.length - 1].time
    ;[130.81, 261.63, 329.63, 392].forEach((hz, i) => note(hz, finish, (i-1.5)*.2, .052, 1.85, .045))
    ;[1046.5, 1318.5, 1568].forEach((hz, i) => note(hz, finish + .08*i, pans[pans.length-1], .019, .75))
  },
}
