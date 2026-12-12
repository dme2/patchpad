import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clockRate,
  createModule,
  drumHits,
  newProject,
  projectSchema,
  removeModule,
} from '../shared/model.ts'
import { connectionFor, connections, moveWithNotes, setConnection, unplug } from '../shared/wiring.ts'
import { Take } from '../src/audio/take.ts'
import { patchCable } from '../src/geometry.ts'

test('cables have compatible sockets, persist in both directions and detach with deleted modules', () => {
  const p = newProject()
  const [synth, drums, recorder, note] = p.modules
  const clock = createModule('clock', -360, 90)
  p.modules.push(clock)
  const output = { module: clock.id }
  const noteOut = { module: note.id }
  const input = { module: synth.id, aux: 'clock' }
  const other = { module: drums.id, aux: 'clock' }
  const track = { module: recorder.id, track: 1 }
  const pin = { module: synth.id, aux: 'note' }
  assert.equal(connectionFor(p, output, track), undefined)
  assert.equal(connectionFor(p, noteOut, track), undefined)
  assert.equal(connectionFor(p, input, noteOut), undefined)
  assert.equal(connectionFor(p, output, pin), undefined)
  assert.equal(connectionFor(p, { module: synth.id }, input), undefined)
  assert.equal(connectionFor(p, { module: synth.id }, other), undefined)
  assert.equal(connectionFor(p, output, { module: recorder.id, aux: 'clock' }), undefined)
  const routed = [
    [input, output],
    [output, other],
    [noteOut, pin],
  ].reduce((project, [a, b]) => setConnection(project, connectionFor(project, a, b), true), p)
  assert.equal(connections(routed).length, 5)
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(routed))), routed)
  assert.equal(connections(unplug(routed, output)).length, 3)
  assert.equal(connections(unplug(routed, other)).length, 4)
  assert.equal(connections(unplug(routed, pin)).length, 4)
  assert.equal(connections(unplug(routed, track)).length, 4)
  assert.equal(connections(removeModule(routed, synth.id)).length, 2)
  for (const m of routed.modules) assert.ok(projectSchema.safeParse(removeModule(routed, m.id)).success)
  const invalid = structuredClone(routed)
  invalid.modules[0].clock = drums.id
  assert.equal(projectSchema.safeParse(invalid).success, false)
  invalid.modules[0].clock = clock.id
  invalid.modules[3].target = note.id
  assert.equal(projectSchema.safeParse(invalid).success, false)
  for (const c of connections(routed))
    assert.doesNotMatch(patchCable(c.source, c.target, c.input, routed.modules), /NaN|Infinity/)
})

test('notes keep independent offsets and cannot make a cycle', () => {
  const p = newProject()
  const [synth, , , note] = p.modules
  const other = createModule('note', 0, 0)
  p.modules.push(other)
  assert.equal(connectionFor(p, { module: note.id }, { module: other.id, aux: 'note' }), undefined)
  note.target = synth.id
  other.target = synth.id
  const result = moveWithNotes(p.modules, synth, { x: synth.x + 37, y: synth.y - 11 })
  assert.equal(result[3].x, note.x + 37)
  assert.equal(result[4].y, other.y - 11)
  const changed = moveWithNotes(result, result[3], { x: 8, y: 17 })
  assert.equal(changed[3].x, 8)
  assert.equal(changed[0].x, result[0].x)
  assert.equal(changed[4].y, result[4].y)
})

test('linked drums use clock divisions including swing and the take keeps its original timing', () => {
  const p = newProject()
  const clock = createModule('clock', 0, 0)
  p.modules.push(clock)
  const drum = p.modules[1]
  drum.clock = clock.id
  drum.pattern = Array.from({ length: 4 }, (_, i) => Array(16).fill(i === 0))
  drum.swing = 0.4
  p.modules[2].tracks[1].armed = true
  for (const rate of [0.5, 1, 2]) {
    clock.rate = rate
    const hits = drumHits(drum, 2, clockRate(p, drum))
    assert.equal(hits.length, 32 * rate)
    assert.equal(hits[1].at, 0.35 / rate)
    assert.equal(hits.at(-1).at < 8, true)
    const result = new Take(p).finish(p, 8)
    const recorded = result.modules[2].tracks[1].clip
    assert.deepEqual(recorded.hits, hits)
    const detached = removeModule(result, clock.id)
    assert.deepEqual(detached.modules[2].tracks[1].clip.hits, hits)
    assert.equal(clockRate(detached, detached.modules[1]), 1)
  }
})
