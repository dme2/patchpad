import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clockRate,
  createModule,
  drumBars,
  drumHits,
  newProject,
  playsPattern,
  projectSchema,
  resizeDrumLoop,
  setInput,
} from '../shared/model.ts'
import { Take } from '../src/audio/take.ts'

const grow = (p) => resizeDrumLoop(p, p.modules[1].id, 1)
const shrink = (p) => resizeDrumLoop(p, p.modules[1].id, -1)

test('one-bar boards retain their repeating beat until expanded, then copy only the last four bars', () => {
  const p = newProject()
  const before = structuredClone(p)
  const initial = p.modules[1]
  assert.equal(shrink(p), p)
  assert.equal(drumBars(initial), 1)
  const four = grow(p)
  assert.deepEqual(p, before)
  assert.deepEqual(drumHits(four.modules[1], 8), drumHits(initial, 8))
  assert.deepEqual(shrink(four), p)
  const eight = grow(four)
  eight.modules[1].pattern[3][127] = true
  const twelve = grow(eight)
  assert.equal(twelve.bars, 12)
  const clap = twelve.modules[1].pattern[3]
  assert.equal(clap[63], false)
  assert.equal(clap[127], true)
  assert.equal(clap[191], true)
  assert.deepEqual(shrink(twelve).modules, eight.modules)
  assert.equal(shrink(twelve).bars, 12)
  const longer = grow({ ...four, bars: 24 })
  assert.equal(longer.bars, 24)
  assert.equal(drumBars(longer.modules[1]), 8)
})

test('drum validation accepts aligned four-bar groups, rejects ragged or oversized lanes and caps expansion', () => {
  let p = newProject()
  for (let n = 4; n <= 32; n += 4) {
    p = grow(p)
    assert.equal(drumBars(p.modules[1]), n)
    assert.equal(p.bars, n)
    assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(p))), p)
  }
  assert.equal(grow(p), p)
  for (const size of [0, 15, 17, 32, 65, 80, 513, 576]) {
    const bad = newProject()
    bad.modules[1].pattern = Array.from({ length: 4 }, () => Array(size).fill(false))
    assert.equal(projectSchema.safeParse(bad).success, false)
  }
  p.modules[1].pattern[2] = Array(64).fill(false)
  assert.equal(projectSchema.safeParse(p).success, false)
})

test('the full drum phrase wraps at its own length with swing, clock rate and a partial final pass', () => {
  const p = grow(newProject())
  const drum = p.modules[1]
  drum.swing = 0.4
  drum.pattern.forEach((row) => row.fill(false))
  drum.pattern[0][0] = true
  drum.pattern[1][17] = true
  drum.pattern[2][50] = true
  drum.pattern[3][63] = true
  const phrase = [
    { at: 0, lane: 0 },
    { at: 4.35, lane: 1 },
    { at: 12.5, lane: 2 },
    { at: 15.85, lane: 3 },
  ]
  assert.deepEqual(drumHits(drum, 4), phrase)
  for (const rate of [0.5, 1, 2]) {
    const hits = drumHits(drum, 8 / rate, rate)
    assert.deepEqual(
      hits,
      [0, 16].flatMap((start) => phrase.map((h) => ({ ...h, at: (start + h.at) / rate }))),
    )
  }
  assert.deepEqual(drumHits(drum, 6).slice(4), [
    { at: 16, lane: 0 },
    { at: 20.35, lane: 1 },
  ])
  const clock = createModule('clock', 0, 0)
  clock.rate = 0.5
  drum.clock = clock.id
  p.modules.push(clock)
  const extended = grow(p)
  assert.equal(extended.bars, 16)
  assert.equal(clockRate(extended, extended.modules[1]), 0.5)
  assert.equal(grow(grow(grow(extended))).bars, 32)
})

test('extending preserves the recorded take, repatching leaves it intact and a new recording replaces it', () => {
  const p = newProject()
  const drum = p.modules[1]
  const recorder = p.modules[2]
  const track = recorder.tracks[1]
  track.armed = true
  track.clip = { kind: 'drums', kit: 'Lo-fi', hits: [{ at: 1, lane: 3 }] }
  assert.equal(playsPattern(track, drum, false), false)
  const expanded = grow(grow(p))
  const current = expanded.modules[2].tracks[1]
  assert.equal(playsPattern(current, expanded.modules[1], false), true)
  assert.deepEqual(current.clip, track.clip)
  assert.equal(track.liveDrums, undefined)
  const unpatched = setInput(expanded, { module: recorder.id, track: 1 }, null)
  assert.equal(unpatched.modules[2].tracks[1].liveDrums, undefined)
  assert.deepEqual(unpatched.modules[2].tracks[1].clip, track.clip)
  const take = new Take(expanded)
  assert.equal(take.finish(expanded, 0), expanded)
  const saved = take.finish(expanded, 19)
  const recorded = saved.modules[2].tracks[1]
  assert.equal(playsPattern(recorded, saved.modules[1], false), false)
  assert.equal(playsPattern(recorded, saved.modules[1], true), true)
  assert.deepEqual(
    recorded.clip.hits,
    drumHits(expanded.modules[1], 8).filter((h) => h.at < 19),
  )
  assert.ok(recorded.clip.hits.some((h) => h.at >= 16))
  assert.ok(projectSchema.safeParse(saved).success)
})

test('a fully populated 32-bar pattern can be recorded at double speed', () => {
  let p = newProject()
  for (let i = 0; i < 8; i++) p = grow(p)
  const clock = createModule('clock', 0, 0)
  clock.rate = 2
  p.modules.push(clock)
  p.modules[1].clock = clock.id
  p.modules[1].pattern.forEach((row) => row.fill(true))
  p.modules[2].tracks[1].armed = true
  const saved = new Take(p).finish(p, 128)
  const hits = saved.modules[2].tracks[1].clip.hits
  assert.equal(hits.length, 4096)
  assert.ok(hits.at(-1).at < 128)
  assert.ok(projectSchema.safeParse(saved).success)
})
