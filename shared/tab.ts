import { z } from 'zod'
import type { MidiNote, Patch, Tab } from './model.ts'

export const STRING_COUNTS = [4, 5, 6] as const
export type StringCount = (typeof STRING_COUNTS)[number]
export const TAB_STEPS = 16
export const MAX_TAB_BARS = 32
export const MAX_FRET = 24
export const LOW_OPEN = 12
export const HIGH_OPEN = 84
export const TAB_PATCH: Patch = { wave: 'triangle', attack: 0, cutoff: 0.85, release: 0.18, pluck: true }

// Row zero is string 1, the top line in printed tablature. Retain all six
// rows even on a short instrument so changing string count is reversible.
export const tunings = {
  4: [
    { name: 'Bass', keys: [43, 38, 33, 28] },
    { name: 'Drop D bass', keys: [43, 38, 33, 26] },
    { name: 'Ukulele', keys: [69, 64, 60, 67] },
  ],
  5: [
    { name: 'Bass', keys: [43, 38, 33, 28, 23] },
    { name: 'High C bass', keys: [48, 43, 38, 33, 28] },
    { name: 'Drop A bass', keys: [43, 38, 33, 28, 21] },
  ],
  6: [
    { name: 'Guitar', keys: [64, 59, 55, 50, 45, 40] },
    { name: 'Drop D', keys: [64, 59, 55, 50, 45, 38] },
    { name: 'Half step down', keys: [63, 58, 54, 49, 44, 39] },
    { name: 'DADGAD', keys: [62, 57, 55, 50, 45, 38] },
    { name: 'Bass', keys: [48, 43, 38, 33, 28, 23] },
  ],
} satisfies Record<StringCount, { name: string; keys: number[] }[]>

const fretSchema = z.union([z.int().min(0).max(MAX_FRET), z.literal('x')]).nullable()
const barSchema = z.array(z.array(fretSchema).length(TAB_STEPS)).length(6)
const tuningSchema = z.array(z.int().min(LOW_OPEN).max(HIGH_OPEN))
export const tabFields = {
  strings: z.literal(STRING_COUNTS),
  tunings: z.object({ 4: tuningSchema.length(4), 5: tuningSchema.length(5), 6: tuningSchema.length(6) }),
  measures: z.array(barSchema).min(1).max(MAX_TAB_BARS),
}
export type Fret = z.infer<typeof fretSchema>
export type TabBar = z.infer<typeof barSchema>
export function blankBar(): TabBar {
  return Array.from({ length: 6 }, () => Array<Fret>(TAB_STEPS).fill(null))
}
export function newTab() {
  return {
    strings: 6 as const,
    tunings: { 4: [...tunings[4][0].keys], 5: [...tunings[5][0].keys], 6: [...tunings[6][0].keys] },
    measures: [blankBar()],
  }
}
export function pitchName(key: number, octave = true) {
  const name = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][key % 12]
  return name + (octave ? Math.floor(key / 12) - 1 : '')
}
export function setFret(tab: Tab, bar: number, row: number, column: number, fret: Fret) {
  if (
    row < 0 ||
    row >= tab.strings ||
    !tab.measures[bar]?.[row] ||
    column < 0 ||
    column >= TAB_STEPS ||
    !fretSchema.safeParse(fret).success ||
    tab.measures[bar][row][column] === fret
  )
    return tab.measures
  const measures = tab.measures.slice()
  const next = (measures[bar] = measures[bar].slice())
  next[row] = next[row].slice()
  next[row][column] = fret
  return measures
}

// A tab loops independently inside the project transport. End notes on the
// next attack or damping mark on that string, or after one beat.
export function tabNotes(tab: Tab, projectBars: number, rate = 1): MidiNote[] {
  const result: MidiNote[] = []
  const tuning = tab.tunings[tab.strings]
  const stepCount = TAB_STEPS * projectBars * rate
  const at = (row: number, step: number) =>
    tab.measures[Math.floor(step / TAB_STEPS) % tab.measures.length][row][step % TAB_STEPS]
  for (let step = 0; step < stepCount; step++) {
    for (let row = 0; row < tab.strings; row++) {
      const fret = at(row, step)
      if (typeof fret !== 'number') continue
      let length = 1
      while (length < 4 && step + length < stepCount && at(row, step + length) === null) length++
      result.push({
        key: tuning[row] + fret,
        at: step / (4 * rate),
        length: length / (4 * rate),
        velocity: step % 4 === 0 ? 0.86 : 0.75,
      })
    }
  }
  return result
}

export function textTab(tab: Tab) {
  const labels = tab.tunings[tab.strings].map((key) => pitchName(key, false))
  const width = Math.max(...labels.map((label) => label.length))
  const lines: string[] = []
  for (let start = 0; start < tab.measures.length; start += 2) {
    const bars = tab.measures.slice(start, start + 2)
    labels.forEach((label, row) => {
      const body = bars
        .map((bar) => bar[row].map((fret) => String(fret ?? '-').padEnd(3, '-')).join(''))
        .join('|')
      lines.push(label.padStart(width) + '|' + body + '|')
    })
    lines.push('')
  }
  return lines.join('\n')
}

// In plain-text tab the horizontal position of an attack carries its timing.
// Use the first character of a two-digit fret, just as textTab does.
export function parseTabText(text: string, tab: Tab) {
  if (text.length > 20000) throw new Error('Use up to 20,000 characters of tab.')
  const blocks = text
    .replace(/\r/g, '')
    .trim()
    .split(/\n(?:[ \t]*\n)+/)
  const measures: TabBar[] = []
  const strings = STRING_COUNTS.find((n) => n === blocks[0].split('\n').length)
  if (!strings) throw new Error('Enter 4, 5 or 6 string lines per block.')
  for (const block of blocks) {
    const rows = block.split('\n').map((line) => {
      const [label, ...parts] = line.trim().split('|')
      if (parts.at(-1) === '') parts.pop()
      if (!parts.length || !/^(?:[A-G][#b♭♯]?\d?|[1-6])?$/i.test(label.trim()))
        throw new Error('Start each line with | or a note name and |.')
      return parts
    })
    if (rows.length !== strings) throw new Error('Use the same number of strings in every block.')
    if (rows.some((parts) => parts.length !== rows[0].length))
      throw new Error('Give every string the same number of bars.')
    for (let i = 0; i < rows[0].length; i++) {
      const index = measures.length
      if (index >= MAX_TAB_BARS) throw new Error('Use up to ' + MAX_TAB_BARS + ' bars.')
      const width = rows[0][i].length
      if (!width || rows.some((parts) => parts[i].length !== width))
        throw new Error('Bar ' + (index + 1) + ' needs the same nonzero width on each string.')
      const bar = blankBar()
      for (const [row, parts] of rows.entries()) {
        const line = parts[i]
        if (/[^0-9xX -]/.test(line))
          throw new Error('Use frets 0–24, x, dashes and spaces between bar lines.')
        for (const match of line.matchAll(/\d+|x/gi)) {
          const fret = match[0].toLowerCase() === 'x' ? 'x' : Number(match[0])
          if (match[0].length > 2 || (fret !== 'x' && fret > MAX_FRET))
            throw new Error('Use frets 0–24 and separate consecutive frets with a dash or space.')
          const step = Math.floor((match.index * TAB_STEPS) / width)
          if (bar[row][step] !== null)
            throw new Error('Two notes share a step on string ' + (row + 1) + ' in bar ' + (index + 1) + '.')
          bar[row][step] = fret
        }
      }
      // A text edit only replaces the strings shown in the draft.
      const previous = tab.measures[index]
      if (previous) for (let r = strings; r < bar.length; r++) bar[r] = previous[r]
      measures.push(bar)
    }
  }
  return { strings, measures }
}
