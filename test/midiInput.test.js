import assert from 'node:assert/strict'
import test from 'node:test'
import { MidiInputs } from '../src/audio/midiInput.ts'

function device(id) {
  return {
    id,
    name: id,
    state: 'connected',
    onmidimessage: null,
    opened: 0,
    closed: 0,
    async open() {
      this.opened++
    },
    async close() {
      this.closed++
    },
    send(...bytes) {
      this.onmidimessage?.({ data: Uint8Array.from(bytes) })
    },
  }
}
function setup(...ports) {
  const access = { inputs: new Map(ports.map((p) => [p.id, p])), onstatechange: null }
  const events = []
  const held = new Map()
  const midi = new MidiInputs(
    (synth, token, key, velocity) => {
      assert.ok(!held.has(token))
      held.set(token, [synth, key])
      events.push(['on', synth, key, velocity])
    },
    (token) => {
      assert.ok(held.has(token))
      events.push(['off', ...held.get(token)])
      held.delete(token)
    },
  )
  midi.watch(access)
  return { midi, access, events, held }
}

test('a selected MIDI input only plays the chosen channel, including both velocity extremes and Note On with velocity zero', async () => {
  const keys = device('Keys'),
    pads = device('Pads')
  const { midi, events } = setup(keys, pads)
  assert.equal(keys.opened, 0)
  midi.connect('lead', keys, 16)
  await Promise.resolve()
  assert.equal(pads.opened, 0)
  keys.send(0xf8)
  keys.send(0x90, 60, 120)
  keys.send(0x9f, 60)
  keys.send(0x9f, 128, 45)
  keys.send(0x9f, 60, 128)
  keys.send(0xef, 60, 100)
  keys.send(0xbf, 1, 127)
  pads.send(0x9f, 60, 120)
  assert.deepEqual(events, [])
  keys.send(0x9f, 0, 1)
  keys.send(0x9f, 127, 127)
  keys.send(0x9f, 127, 0)
  keys.send(0x8f, 0, 35)
  assert.deepEqual(events, [
    ['on', 'lead', 0, 1 / 127],
    ['on', 'lead', 127, 1],
    ['off', 'lead', 127],
    ['off', 'lead', 0],
  ])
})

test('an input check distinguishes repeated pad hits from keys, even when a channel is filtered', async () => {
  const mpk = device('MPK')
  const { midi, events, held } = setup(mpk)
  const finish = midi.testInput(mpk)
  await Promise.resolve()
  const strike = (channel, key) => {
    mpk.send(0x90 + channel - 1, key, 90)
    mpk.send(0x90 + channel - 1, key, 0)
  }
  strike(10, 45)
  strike(10, 45)
  strike(1, 48)
  strike(1, 60)
  strike(1, 72)
  strike(10, 45)
  mpk.send(0xb0, 1, 63)
  mpk.send(0x80, 99, 50)
  assert.deepEqual(events, [])
  const pairs = (synth) => midi.recentNotes(synth).map((n) => [n.channel, n.key])
  strike(10, 45)
  assert.deepEqual(pairs(), [
    [10, 45],
    [1, 48],
    [1, 60],
    [1, 72],
    [10, 45],
    [10, 45],
  ])
  midi.connect('pads', mpk, 10)
  midi.connect('both', mpk)
  assert.deepEqual(pairs('pads'), [])
  finish()
  assert.deepEqual(pairs(), [])
  mpk.send(0x90, 60, 100)
  mpk.send(0x99, 60, 70)
  assert.equal(held.size, 3)
  assert.deepEqual(pairs('pads'), [
    [1, 60],
    [10, 60],
  ])
  midi.clearRecent('both')
  assert.deepEqual(pairs('both'), [])
  assert.equal(pairs('pads').length, 2)
  assert.equal(held.size, 3)
  mpk.send(0x89, 60, 0)
  assert.deepEqual([...held.values()], [['both', 60]])
  mpk.send(0x90, 60, 0)
  assert.equal(held.size, 0)
  midi.disconnect('both')
  midi.disconnect('pads')
  assert.equal(mpk.closed, 1)
  midi.connect('both', mpk)
  await Promise.resolve()
  assert.deepEqual(pairs('both'), [])
})

test('All inputs merges simultaneous messages in arrival order and drops unplugged ports', async () => {
  const keys = device('Keys')
  const pads = device('Pads')
  const { midi, access } = setup(keys, pads)
  midi.connect('all', null)
  await Promise.resolve()
  pads.send(0x99, 44, 101)
  keys.send(0x90, 60, 64)
  pads.send(0x99, 45, 102)
  const pitches = () => midi.recentNotes('all').map((n) => n.key)
  assert.deepEqual(pitches(), [44, 60, 45])
  pads.state = 'disconnected'
  access.onstatechange()
  assert.deepEqual(pitches(), [60])
})

test('the pedal holds released notes, handles restrikes and leaves other channels independent', async () => {
  const port = device('Footswitch')
  const { midi, held, events } = setup(port)
  midi.connect('lead', port)
  await Promise.resolve()
  port.send(0xb0, 64, 64)
  port.send(0x90, 60, 96)
  port.send(0x80, 60, 0)
  port.send(0x91, 60, 72)
  port.send(0x91, 60, 0)
  assert.equal(held.size, 1)
  assert.ok(midi.notes('lead')[0].sustained)
  port.send(0x90, 60, 120)
  assert.deepEqual(events.slice(-2), [
    ['off', 'lead', 60],
    ['on', 'lead', 60, 120 / 127],
  ])
  port.send(0x90, 60, 0)
  port.send(0x90, 63, 79)
  port.send(0xb0, 64, 63)
  assert.deepEqual([...held.values()], [['lead', 63]])
  port.send(0xb0, 64, 127)
  port.send(0x80, 63, 0)
  port.send(0xb0, 121, 0)
  assert.equal(held.size, 0)
  port.send(0x90, 64, 90)
  midi.release()
  assert.equal(held.size, 0)
})

test('synths share one input listener and isolate repeated notes, channels and controllers', async () => {
  const piano = device('Piano'),
    pads = device('Pads')
  const { midi, held, access } = setup(piano, pads)
  midi.connect('bass', piano, 1)
  midi.connect('lead', null)
  await Promise.resolve()
  assert.equal(piano.opened, 1)
  piano.send(0x90, 55, 80)
  piano.send(0x91, 55, 80)
  pads.send(0x90, 55, 80)
  assert.equal(held.size, 4)
  piano.send(0xb0, 123, 0)
  assert.equal(held.size, 2)
  assert.equal(midi.notes('bass').length, 0)
  piano.send(0x90, 60, 54)
  midi.disconnect('bass')
  assert.equal(piano.closed, 0)
  assert.equal(midi.notes('lead').length, 3)
  piano.send(0xb1, 120, 0)
  assert.equal(midi.notes('lead').length, 2)
  midi.disconnect('lead')
  assert.equal(held.size, 0)
  assert.equal(piano.closed, 1)
  assert.equal(pads.closed, 1)
  assert.equal(piano.onmidimessage, null)
  assert.equal(access.onstatechange, null)
})

test('a removed or replaced device releases only its keys and ignores stale input', async () => {
  const a = device('A'),
    b = device('B')
  const { midi, access, held } = setup(a, b)
  midi.connect('first', a)
  midi.connect('second', b)
  await Promise.resolve()
  const stale = a.onmidimessage
  a.send(0x91, 32, 78)
  b.send(0x91, 32, 80)
  access.onstatechange()
  assert.equal(held.size, 2)
  a.state = 'disconnected'
  access.onstatechange()
  assert.equal(midi.status('first'), 'waiting')
  assert.deepEqual([...held.values()], [['second', 32]])
  const next = device('A')
  access.inputs.set('A', next)
  access.onstatechange()
  await Promise.resolve()
  assert.equal(midi.status('first'), 'connected')
  stale({ data: [0x90, 33, 56] })
  assert.equal(held.size, 1)
  next.send(0x90, 41, 99)
  assert.equal(held.size, 2)
  midi.connect('first', b, 2)
  assert.equal(held.size, 1)
  assert.equal(next.onmidimessage, null)
})

test('changing ports while opening and retrying after an open error never leaves a stray listener', async () => {
  const slow = device('slow'),
    blocked = device('blocked')
  let finish
  slow.open = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  blocked.open = async () => {
    throw new Error('Device busy')
  }
  const { midi, held } = setup(slow, blocked)
  midi.connect('lead', slow)
  assert.equal(midi.status('lead'), 'opening')
  midi.connect('lead', blocked)
  finish()
  await Promise.resolve()
  assert.equal(slow.onmidimessage, null)
  assert.equal(midi.status('lead'), 'failed')
  blocked.open = async () => {}
  midi.connect('lead', blocked)
  await Promise.resolve()
  blocked.send(0x90, 57, 100)
  assert.equal(held.size, 1)
  assert.equal(midi.status('lead'), 'connected')
})
