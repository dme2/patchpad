import test from 'node:test'
import assert from 'node:assert/strict'
import {
  allAudio,
  canTrimRecorder,
  createModule,
  emptyTrack,
  moduleSize,
  newProject,
  portLocation,
  projectSchema,
  resizeRecorder,
  setInput,
  TRACK_HEIGHT,
} from '../shared/model.ts'
import { connections, unplug } from '../shared/wiring.ts'
import { Take } from '../src/audio/take.ts'
import { fit, portAt, positionFor } from '../src/geometry.ts'

test('four-track projects grow to eight independent rows without changing existing clips or cables', () => {
  const old = newProject()
  const [synth, drums, rec, note] = old.modules
  const original = structuredClone(old)
  assert.deepEqual(projectSchema.parse(old), original)
  assert.equal(resizeRecorder(old, rec.id, -1), old)
  assert.equal(resizeRecorder(old, drums.id, 1), old)
  let p = old
  for (let n = 5; n <= 8; n++) {
    p = resizeRecorder(p, rec.id, 1)
    const current = p.modules[2]
    assert.equal(current.tracks.length, n)
    assert.equal(current.name, n + '-Track Recorder')
    assert.deepEqual(current.tracks[n - 1], emptyTrack())
    assert.deepEqual(current.tracks.slice(0, 4), rec.tracks)
    assert.equal(new Set(current.tracks).size, n)
    assert.equal(moduleSize(current).h, 342 + (n - 4) * TRACK_HEIGHT)
    assert.equal(p.modules[3].y, note.y + (n - 4) * TRACK_HEIGHT)
    assert.equal(portLocation(current, n - 1).y, current.y + moduleSize(current).h - 37)
    assert.deepEqual(projectSchema.parse(p), p)
  }
  assert.equal(resizeRecorder(p, rec.id, 1), p)
  assert.deepEqual(old, original)
  const last = { module: rec.id, track: 7 }
  assert.equal(portAt(old, last), undefined)
  const routed = setInput(p, last, synth.id)
  assert.equal(resizeRecorder(routed, rec.id, -1), routed)
  assert.equal(connections(routed).at(-1).input, 7)
  const detached = unplug(routed, last)
  assert.ok(canTrimRecorder(detached.modules[2]))
  assert.equal(resizeRecorder(detached, rec.id, -1).modules[2].tracks.length, 7)
})

test('all eight armed inputs record in one pass, retaining custom titles and independent mix settings', () => {
  let p = newProject()
  const [synth, drums, rec] = p.modules
  for (let n = 0; n < 4; n++) p = resizeRecorder(p, rec.id, 1)
  const titles = Array.from({ length: 8 }, (_, i) => 'Take ' + (i + 1))
  for (const [i, title] of titles.entries()) {
    p = setInput(p, { module: rec.id, track: i }, i === 7 ? 'mic' : i % 2 ? drums.id : synth.id)
    Object.assign(p.modules[2].tracks[i], { title, volume: (i + 1) / 8 })
  }
  const take = new Take(p)
  take.noteOn('key', synth.id, 65, 0.7, 0.1)
  const mic = {
    kind: 'audio',
    title: 'Recorded audio',
    asset: crypto.randomUUID(),
    duration: 1,
    peaks: [0.2],
  }
  const result = take.finish(p, 2, mic)
  const tracks = result.modules[2].tracks
  for (const [i, t] of tracks.entries()) {
    assert.equal(t.title, titles[i])
    assert.equal(t.volume, (i + 1) / 8)
    if (i === 7) assert.deepEqual(t.clip, mic)
    else if (i % 2) assert.ok(t.clip.hits.length)
    else assert.ok(t.clip.notes.some((note) => note.key === 65))
  }
  assert.deepEqual(allAudio(result), new Set([mic.asset]))
  const port = { module: rec.id, track: 7 }
  const detached = unplug(result, port)
  assert.equal(resizeRecorder(detached, rec.id, -1), detached)
  const restored = projectSchema.parse(JSON.parse(JSON.stringify(setInput(detached, port, drums.id))))
  assert.equal(restored.modules[2].tracks[7].title, titles[7])
  assert.deepEqual(restored.modules[2].tracks[7].clip, mic)
})

test('growth respects custom names, nearby stacks, pinned notes and placement of later modules', () => {
  const p = newProject()
  const [synth, , rec, note] = p.modules
  rec.name = 'Side A'
  const lower = createModule('recorder', rec.x, note.y + moduleSize(note).h + 20)
  const pinned = createModule('note', lower.x + 650, lower.y + 4)
  pinned.target = lower.id
  const distant = createModule('clock', rec.x + 850, note.y)
  p.modules.push(lower, pinned, distant)
  const grown = resizeRecorder(p, rec.id, 1)
  assert.equal(grown.modules[2].name, rec.name)
  assert.equal(grown.modules[0], synth)
  assert.equal(grown.modules[4].y, lower.y + TRACK_HEIGHT)
  assert.equal(grown.modules[5].y, pinned.y + TRACK_HEIGHT)
  assert.equal(grown.modules[6], distant)
  assert.equal(grown.modules[4].tracks.length, 4)
  const current = grown.modules[2]
  const area = { w: 1200, h: 700 }
  const view = fit([current], area)
  const place = positionFor([current], createModule('note', 0, 0), view, area)
  assert.equal(place.y, current.y + moduleSize(current).h + 44)
})
