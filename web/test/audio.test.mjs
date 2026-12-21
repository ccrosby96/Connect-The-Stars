import test from 'node:test'
import assert from 'node:assert/strict'
import { melody } from '../src/audio/score.ts'
import { sounds } from '../src/audio/sounds.ts'

test('victory notes follow the visual pulse and resolve on C', () => {
  for (const count of [3,5,9,21]) {
    const notes = melody(count)
    assert.equal(notes.length, count)
    assert.equal(notes[0].time, .6)
    assert.equal(notes.at(-1).time, 2.2)
    assert.ok(notes.every((n,i) => !i || n.hz >= notes[i-1].hz))
    assert.ok([2,4].includes(notes.at(-1).hz / notes[0].hz))
  }
})

test('mute cancels scheduled sounds and ambience can be stopped', () => {
  const starts = [], fades = [], stops = []
  class Audio {
    currentTime = 0
    state = 'running'
    createGain() {
      return { context:this, connect: n=>n, disconnect() {}, gain: {
        setTargetAtTime: v=>fades.push(v), setValueAtTime(){}, linearRampToValueAtTime(){}, exponentialRampToValueAtTime(){}
      } }
    }
    createStereoPanner() { return {connect:n=>n,pan:{}} }
    createOscillator() { return {connect:n=>n,frequency:{},start:t=>starts.push(t),stop:t=>stops.push(t)} }
  }
  globalThis.window = { AudioContext:Audio, setTimeout:fn=>fn() }
  globalThis.AudioContext = Audio
  globalThis.document = { hidden:false }
  sounds.unlock()
  sounds.victory([-.5,0,.5])
  assert.ok(starts.some(t=>t>2.2))
  sounds.configure({ muted:true,ambient:false })
  assert.equal(fades.at(-1),0)
  const count = starts.length
  sounds.miss()
  assert.equal(starts.length,count)
  sounds.configure({ muted:false,ambient:true })
  const before = stops.length
  sounds.configure({ muted:false,ambient:false })
  assert.equal(stops.length-before,8)
})
