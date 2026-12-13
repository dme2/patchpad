import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createModule,
  newProject,
  projectSchema,
  removeModule,
  setInput,
  MAX_EVENTS,
} from '../shared/model.ts'
import {
  blankBar,
  MAX_TAB_BARS,
  parseTabText,
  setFret,
  STRING_COUNTS,
  tabNotes,
  textTab,
} from '../shared/tab.ts'
import { Take } from '../src/audio/take.ts'

const makeTab = () => createModule('tab', 0, 0)

test('each string count accepts valid saved tabs and rejects unsupported counts, shapes and pitches', () => {
  const tab = makeTab()
  const valid = (m) => projectSchema.safeParse({ ...newProject(true), modules: [m] }).success
  for (const strings of STRING_COUNTS) assert.ok(valid({ ...tab, strings }))
  for (const strings of [3, 7, 4.5, '5', null]) assert.ok(!valid({ ...tab, strings }))
  for (const fret of [-1, 25, 2.5, '12', 'h']) {
    tab.measures[0][0][0] = fret
    assert.ok(!valid(tab))
  }
  tab.measures[0][0][0] = 'x'
  assert.ok(valid(tab))
  for (const tuning of [
    [43, 38, 33],
    [11, 38, 33, 28],
    [85, 38, 33, 28],
    [43, 38, 33, 28.5],
  ])
    assert.ok(!valid({ ...tab, tunings: { ...tab.tunings, 4: tuning } }))
  for (const measures of [
    [],
    [blankBar().slice(0, 5)],
    [blankBar().map((line) => line.slice(1))],
    Array(MAX_TAB_BARS + 1).fill(blankBar()),
  ])
    assert.ok(!valid({ ...tab, measures }))
})

test('editing preserves other bars and strings and hiding rows only silences them', () => {
  const tab = makeTab()
  tab.measures.push(blankBar())
  const measures = setFret(tab, 0, 5, 1, 12)
  assert.equal(tab.measures[0][5][1], null)
  assert.equal(measures[0][5][1], 12)
  assert.equal(measures[0][4], tab.measures[0][4])
  assert.equal(measures[1], tab.measures[1])
  const bass = { ...tab, measures, strings: 4 }
  assert.equal(setFret(bass, 0, 5, 1, 0), measures)
  assert.equal(setFret(bass, 0, 0, 16, 7), measures)
  assert.equal(setFret(bass, 0, 0, 15, 25), measures)
  assert.deepEqual(tabNotes(bass, 2), [])
  assert.deepEqual(tabNotes({ ...bass, strings: 6 }, 2), [{ key: 52, at: 0.25, length: 1, velocity: 0.75 }])
})

test('a chord rings independently on each string across a bar line until a fret, x or the loop end', () => {
  const tab = makeTab()
  const [first, second] = (tab.measures = [blankBar(), blankBar()])
  first[0][15] = 0
  first[1][15] = 5
  first[2][15] = 0
  second[0][0] = 'x'
  second[1][1] = 7
  const shape = (notes) => notes.map((n) => [n.key, n.at, n.length])
  assert.deepEqual(shape(tabNotes(tab, 2)), [
    [64, 3.75, 0.25],
    [64, 3.75, 0.5],
    [55, 3.75, 1],
    [66, 4.25, 1],
  ])
  assert.deepEqual(shape(tabNotes(tab, 1)), [
    [64, 3.75, 0.25],
    [64, 3.75, 0.25],
    [55, 3.75, 0.25],
  ])
  assert.equal(tabNotes(tab, 4, 0.5)[0].at, 7.5)
  assert.equal(tabNotes(tab, 2, 2)[4].at, 5.875)
})

test('text round-trips all pitches, double digits, dashes and muted rows on every instrument', () => {
  const tab = makeTab()
  tab.measures = Array.from({ length: MAX_TAB_BARS }, (_, i) =>
    blankBar().map((line, r) =>
      line.map((_, c) => {
        const n = (i * 16 + c + r) % 27
        return n === 26 ? null : n === 25 ? 'x' : n
      }),
    ),
  )
  for (const strings of STRING_COUNTS) {
    tab.strings = strings
    tab.tunings[strings][0] = 66
    for (const length of [1, 3, MAX_TAB_BARS]) {
      const m = { ...tab, measures: tab.measures.slice(0, length) }
      const text = textTab(m)
      assert.match(text, /^F#\|/)
      assert.equal(text.trim().split('\n\n').length, Math.ceil(length / 2))
      const result = parseTabText(text.replaceAll('\n', '\r\n'), m)
      assert.deepEqual(result, { strings, measures: m.measures })
    }
  }
})

test('plain-text input maps equal-width bars to sixteenths and rejects ambiguous timing', () => {
  const tab = makeTab()
  const riff = 'G|--5-|\nD|----|\nA|----|\nE|12-X|'
  const parsed = parseTabText(riff, tab)
  assert.equal(parsed.strings, 4)
  assert.equal(parsed.measures[0][0][8], 5)
  assert.equal(parsed.measures[0][3][0], 12)
  assert.equal(parsed.measures[0][3][12], 'x')
  for (const bad of [
    '',
    riff.replace('5', 'h'),
    riff.replace('12', '25'),
    riff.replace('5', '55'),
    riff + '\nB|-----|',
    riff + '\n\n' + riff + '\nB|----|',
    riff.replace('--5-', '-|-5-'),
    ('|x0' + '-'.repeat(40) + '|\n').repeat(4),
    Array(MAX_TAB_BARS + 1)
      .fill(riff)
      .join('\n\n'),
  ])
    assert.throws(() => parseTabText(bad, tab))
  assert.deepEqual(tab.measures, [blankBar()])
})

test('a tab take freezes the original tuning and clock speed, trims at stop and preserves the clip on silence', () => {
  const tab = makeTab()
  const clock = createModule('clock', 0, 0)
  clock.rate = 2
  tab.clock = clock.id
  tab.measures[0][5][0] = 0
  tab.measures[0][5][2] = 7
  const recorder = createModule('recorder', 0, 0)
  const project = setInput(
    { ...newProject(true), modules: [tab, clock, recorder] },
    { module: recorder.id, track: 1 },
    tab.id,
  )
  const take = new Take(project)
  const changed = structuredClone(project)
  changed.modules[0].tunings[6][5] = 38
  changed.modules[1].rate = 1
  const recorded = take.finish(changed, 0.375)
  const clip = recorded.modules[2].tracks[1].clip
  assert.equal(clip.patch.pluck, true)
  assert.deepEqual(
    clip.notes.map((n) => [n.key, n.at, n.length]),
    [
      [40, 0, 0.25],
      [47, 0.25, 0.125],
    ],
  )
  const silent = structuredClone(recorded)
  silent.modules[0].measures = [blankBar()]
  assert.equal(new Take(silent).finish(silent, 4), silent)
  const noClock = removeModule(recorded, clock.id)
  assert.equal(noClock.modules[0].clock, undefined)
  const detached = removeModule(noClock, tab.id)
  assert.equal(detached.modules[0].tracks[1].clip, clip)
  assert.equal(detached.modules[0].tracks[1].source, null)
  assert.ok(projectSchema.safeParse(detached).success)
})

test('a full double-speed 32-bar take fits the project event limit', () => {
  const tab = makeTab()
  tab.measures = [blankBar().map((line) => line.fill(24))]
  const notes = tabNotes(tab, 32, 2)
  assert.equal(notes.length, 32 * 2 * 16 * 6)
  assert.ok(notes.length <= MAX_EVENTS)
  assert.equal(notes.at(-1).at + notes.at(-1).length, 128)
})
