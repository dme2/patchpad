import test from 'node:test'
import assert from 'node:assert/strict'
import { drumHits, newProject, projectSchema, removeModule, setInput, portLocation } from '../shared/model.ts'
import { Take } from '../src/audio/take.ts'
import { pitchHz, drumPeaks, projectSeconds, hasSolo, isAudible } from '../src/audio/sound.ts'
import { encodeMidi, encodeWave, waveformPeaks } from '../src/audio/codec.ts'
import { scaleAt, toWorld, fit, cable } from '../src/geometry.ts'

test('repatching a synth arms the chosen track, unplugging retains the recorded notes', () => {
  const p = newProject()
  const [synth, drums, r] = p.modules
  const patched = setInput(p, { module: r.id, track: 3 }, synth.id)
  assert.equal(patched.modules[2].tracks[3].armed, true)
  assert.equal(p.modules[2].tracks[3].source, null)
  const take = new Take(patched)
  take.noteOn('A', synth.id, 60, 0.81, 1)
  take.noteOn('S', synth.id, 64, 0.76, 1.25)
  take.noteOff('A', 1.5)
  take.noteOn('other', drums.id, 56, 0.7, 1.7)
  const recorded = take.finish(patched, 2)
  const detached = removeModule(recorded, synth.id)
  const tracks = detached.modules[1].tracks
  assert.equal(tracks[0].clip.notes.length, r.tracks[0].clip.notes.length + 2)
  assert.equal(tracks[3].source, null)
  assert.equal(tracks[3].armed, false)
  assert.deepEqual(tracks[3].clip.notes, [
    { at: 1, length: 0.5, key: 60, velocity: 0.81 },
    { at: 1.25, length: 0.75, key: 64, velocity: 0.76 },
  ])
  assert.equal(tracks[1].source, drums.id)
  assert.ok(projectSchema.safeParse(detached).success)
})

test('MIDI overdub is non-destructive on silence, trims held notes, ignores events beyond the end', () => {
  const p = newProject()
  const id = p.modules[0].id
  const existing = p.modules[2].tracks[0].clip
  const take = new Take(p)
  assert.equal(take.finish(p, 16), p)
  take.noteOn('before', id, 64, 0.7, -0.05)
  take.noteOff('before', 0.125)
  take.noteOn('held', id, 127, 1, 15.99)
  take.noteOn('late', id, 0, 1, 16)
  const out = take.finish(p, 16)
  const notes = out.modules[2].tracks[0].clip.notes
  assert.equal(notes.length, existing.notes.length + 2)
  assert.equal(notes.at(-1).at + notes.at(-1).length, 16)
  assert.ok(projectSchema.safeParse(out).success)
})

test('swing moves alternate sixteenths and a drum take ends at stop time', () => {
  const p = newProject()
  const drum = p.modules[1]
  drum.swing = 0.4
  drum.pattern = Array.from({ length: 4 }, (_, i) => Array(16).fill(i === 2))
  const pattern = drumHits(drum, 2)
  assert.deepEqual(
    pattern.slice(0, 4).map((h) => h.at),
    [0, 0.35, 0.5, 0.85],
  )
  assert.equal(pattern[16].at, 4)
  p.modules[2].tracks[1].armed = true
  const recording = new Take(p).finish(p, 1)
  const clip = recording.modules[2].tracks[1].clip
  assert.deepEqual(clip.hits, pattern.slice(0, 4))
  assert.deepEqual(drumPeaks('Studio', clip.hits, 4, 120, 256), drumPeaks('Studio', clip.hits, 4, 120, 256))
  assert.notDeepEqual(
    drumPeaks('Studio', clip.hits, 4, 120, 256),
    drumPeaks('Analog', clip.hits, 4, 120, 256),
  )
})

test('pitch, timing and solo/mute semantics are consistent', () => {
  assert.equal(pitchHz(69), 440)
  assert.equal(pitchHz(57), 220)
  const p = newProject()
  p.tempo = 120
  assert.equal(projectSeconds(p), 8)
  const [a, b] = p.modules[2].tracks
  assert.equal(hasSolo(p), false)
  assert.equal(isAudible(a, false), true)
  b.solo = true
  assert.equal(hasSolo(p), true)
  assert.equal(isAudible(a, true), false)
  assert.equal(isAudible(b, true), true)
  b.mute = true
  assert.equal(isAudible(b, true), false)
})

test('PCM headers contain correct lengths and clipped stereo channels are interleaved', () => {
  const left = Float32Array.from([-2, 0.5, 1.5])
  const right = Float32Array.from([1, -0.5, 0])
  const bytes = Buffer.from(encodeWave([left, right], 48000))
  assert.equal(bytes.length, 56)
  assert.equal(bytes.readUInt32LE(4), 48)
  assert.equal(bytes.readUInt32LE(40), 12)
  assert.equal(bytes.readUInt32LE(28), 192000)
  assert.deepEqual(
    [...Array(6)].map((_, i) => bytes.readInt16LE(44 + i * 2)),
    [-32768, 32767, 16384, -16384, 32767, 0],
  )
  assert.deepEqual(waveformPeaks([left, right], 3), [1, 0.5, 1])
})

test('MIDI export includes the tempo, mixed notes, GM drums and end marker', () => {
  const midi = Buffer.from(
    encodeMidi(120, [{ key: 60, velocity: 1, at: 0, length: 1 }], [{ lane: 1, at: 0 }]),
  )
  assert.equal(midi.toString('ascii', 0, 4), 'MThd')
  assert.equal(midi.readUInt16BE(12), 480)
  assert.equal(midi.readUInt32BE(18), midi.length - 22)
  assert.deepEqual([...midi.subarray(22, 29)], [0, 255, 81, 3, 7, 161, 32])
  assert.ok(midi.includes(Buffer.from([144, 60, 127])))
  assert.ok(midi.includes(Buffer.from([153, 38, 102])))
  assert.deepEqual([...midi.subarray(-4)], [0, 255, 47, 0])
})

test('zoom keeps the focal point stationary, framing includes drawings and reversed cables remain finite', () => {
  const p = newProject()
  const view = fit(p.modules, { w: 1440, h: 820 })
  const point = { x: 740, y: 375 }
  const before = toWorld(view, point),
    after = toWorld(scaleAt(view, 1.7, point), point)
  assert.ok(Math.hypot(before.x - after.x, before.y - after.y) < 1e-9)
  const all = fit(p.modules, { w: 1440, h: 820 }, [
    {
      points: [
        [-400, -400],
        [1800, 1200],
      ],
    },
  ])
  assert.ok(all.zoom < view.zoom)
  assert.ok(all.x - 400 * all.zoom > 0)
  const start = portLocation(p.modules[0])
  const end = portLocation({ ...p.modules[2], x: -300 }, 1)
  assert.doesNotMatch(cable(start, end), /NaN|Infinity/)
})

test('MIDI clock starts and stops, sends exactly 24 ticks per quarter and resumes at song position', async () => {
  const { MidiClock } = await import('../src/audio/midiClock.ts')
  const sent = []
  const port = { send: (bytes, time) => sent.push({ bytes, time }), close: async () => {}, clear: () => {} }
  const clock = new MidiClock('clock', port, () => assert.fail('unexpected MIDI fault'))
  clock.start(120, 10, 0, 9.98)
  for (let i = 0; i < 4; i++) clock.schedule(10 + i / 8, 10 + (i + 1) / 8)
  clock.stop()
  assert.equal(sent[0].bytes[0], 250)
  assert.equal(sent.filter((m) => m.bytes[0] === 248).length, 24)
  assert.equal(sent.at(-1).bytes[0], 252)
  assert.ok(Math.abs(sent[2].time - sent[1].time - 1000 / 48) < 0.01)
  clock.start(120, 10, 34, 26.95)
  assert.deepEqual(sent.at(-2).bytes, [242, 8, 1])
  assert.deepEqual(sent.at(-1).bytes, [251])
  clock.disconnect()
  assert.equal(clock.running, false)
  assert.equal(port.onstatechange, null)
})
