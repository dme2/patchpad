import { z } from 'zod'
import { newTab, tabFields } from './tab.ts'

export const MAX_MODULES = 48
export const DEFAULT_TRACKS = 4
export const MAX_TRACKS = 8
export const MAX_TRACK_TITLE = 48
export const TRACK_HEIGHT = 63
export const MAX_SECONDS = 180
export const TEMPO_MIN = 40
export const TEMPO_MAX = 240
export const BAR_OPTIONS = [1, 2, 4, 8, 12, 16, 20, 24, 28, 32] as const
export const MAX_BARS = BAR_OPTIONS[BAR_OPTIONS.length - 1]
export const DRUM_STEPS = 16
export const DRUM_GROUP = 4
export const LANES = ['Kick', 'Snare', 'Hi-hat', 'Clap'] as const
export const WAVES = ['sine', 'triangle', 'sawtooth', 'square'] as const
export const KITS = ['Studio', 'Analog', 'Lo-fi'] as const
export const MAX_EVENTS = 8192
export const INKS = ['#38383f', '#8653da', '#ef7040', '#139a82', '#4281cf'] as const
export const MAX_STROKES = 500
export const MAX_POINTS = 70000
export const MAX_PATH = 4096
export const COLORS = {
  synth: '#8055e8',
  drums: '#ed7343',
  tab: '#cc4578',
  recorder: '#1d9985',
  note: '#d09a20',
  clock: '#4681ce',
  mic: '#168f86',
}
export const NAMES = {
  synth: 'MIDI Synth',
  drums: 'Drum Machine',
  tab: 'Tab Editor',
  recorder: DEFAULT_TRACKS + '-Track Recorder',
  note: 'Notepad',
  clock: 'Clock',
}
export const SIZES = {
  synth: { w: 464, h: 288 },
  drums: { w: 504, h: 274 },
  tab: { w: 540, h: 378 },
  recorder: { w: 540, h: 90 + DEFAULT_TRACKS * TRACK_HEIGHT },
  note: { w: 354, h: 188 },
  clock: { w: 240, h: 228 },
}
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export const uid = () => crypto.randomUUID()
const unit = z.number().min(0).max(1)
const position = z.number().min(-1000000).max(1000000)
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const base = { id, x: position, y: position, name: z.string().min(1).max(48) }
export const patchSchema = z.object({
  pluck: z.literal(true).optional(),
  wave: z.enum(WAVES),
  attack: unit,
  cutoff: unit,
  release: unit,
})
export type Patch = z.infer<typeof patchSchema>
const synthSchema = z.object({
  ...base,
  kind: z.literal('synth'),
  clock: id.optional(),
  volume: unit,
  patch: patchSchema,
  octave: z.int().min(1).max(6),
  arp: z.boolean(),
})
const drumSchema = z.object({
  ...base,
  kind: z.literal('drums'),
  clock: id.optional(),
  volume: unit,
  kit: z.enum(KITS),
  swing: z.number().min(0).max(0.65),
  // Older boards store a single bar. Extended patterns keep the same four
  // lanes with sixteen consecutive steps per bar.
  pattern: z
    .array(
      z
        .array(z.boolean())
        .min(DRUM_STEPS)
        .max(MAX_BARS * DRUM_STEPS),
    )
    .length(LANES.length)
    .refine((rows) => {
      const steps = rows[0]?.length
      return (
        (steps === DRUM_STEPS || steps % (DRUM_STEPS * DRUM_GROUP) === 0) &&
        rows.every((row) => row.length === steps)
      )
    }, 'Drum lanes must span one bar or equal groups of four bars.'),
})
const tabSchema = z.object({
  ...base,
  kind: z.literal('tab'),
  clock: id.optional(),
  volume: unit,
  ...tabFields,
})
const noteSchema = z.object({
  ...base,
  kind: z.literal('note'),
  target: id.optional(),
  text: z.string().max(12000),
  color: z.enum(['lemon', 'mint', 'peach', 'lilac']),
  handwriting: z.boolean(),
})
export const CLOCK_RATES = [0.5, 1, 2] as const
const clockSchema = z.object({ ...base, kind: z.literal('clock'), rate: z.literal(CLOCK_RATES).default(1) })
const time = z.number().min(0).max(128)
const noteEvent = z.object({
  at: time,
  length: time.positive(),
  key: z.int().min(0).max(127),
  velocity: unit,
})
const drumEvent = z.object({ at: time, lane: z.int().min(0).max(3) })
export const clipSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('synth'), notes: z.array(noteEvent).max(MAX_EVENTS), patch: patchSchema }),
  z.object({ kind: z.literal('drums'), hits: z.array(drumEvent).max(MAX_EVENTS), kit: z.enum(KITS) }),
  z.object({
    kind: z.literal('audio'),
    asset: z.uuid(),
    duration: z
      .number()
      .positive()
      .max(MAX_SECONDS + 0.1),
    peaks: z.array(unit).max(2048),
    title: z.string().max(100),
  }),
])
const trackSchema = z.object({
  title: z.string().trim().min(1).max(MAX_TRACK_TITLE).optional(),
  source: id.nullable(),
  clip: clipSchema.nullable(),
  liveDrums: z.boolean().optional(),
  armed: z.boolean(),
  mute: z.boolean(),
  solo: z.boolean(),
  volume: unit,
})
const recorderSchema = z.object({
  ...base,
  kind: z.literal('recorder'),
  tracks: z.array(trackSchema).min(DEFAULT_TRACKS).max(MAX_TRACKS),
})
export const moduleSchema = z.discriminatedUnion('kind', [
  synthSchema,
  drumSchema,
  tabSchema,
  noteSchema,
  recorderSchema,
  clockSchema,
])
const strokeSchema = z.object({
  id,
  ink: z.enum(INKS),
  size: z.union([z.literal(2.5), z.literal(5)]),
  points: z
    .array(z.tuple([position, position]))
    .min(1)
    .max(MAX_PATH),
})
export type Stroke = z.infer<typeof strokeSchema>
export const projectSchema = z
  .object({
    version: z.literal(1),
    title: z.string().min(1).max(80),
    tempo: z.int().min(TEMPO_MIN).max(TEMPO_MAX),
    bars: z.int().refine((v) => BAR_OPTIONS.some((n) => n === v)),
    loop: z.boolean(),
    click: z.boolean(),
    modules: z.array(moduleSchema).max(MAX_MODULES),
    strokes: z.array(strokeSchema).max(MAX_STROKES).default([]),
  })
  .refine((p) => {
    if (p.strokes.reduce((sum, line) => sum + line.points.length, 0) > MAX_POINTS) return false
    const ids = new Set(p.modules.map((m) => m.id))
    if (ids.size !== p.modules.length || ids.has('mic')) return false
    const sources = new Set(p.modules.filter(isSource).map((m) => m.id))
    const byId = new Map(p.modules.map((m) => [m.id, m]))
    return p.modules.every((m) => {
      if (isSource(m)) return !m.clock || byId.get(m.clock)?.kind === 'clock'
      if (m.kind === 'note') return !m.target || (ids.has(m.target) && byId.get(m.target)?.kind !== 'note')
      return (
        m.kind !== 'recorder' ||
        m.tracks.every((t) => !t.source || t.source === 'mic' || sources.has(t.source))
      )
    })
  }, 'Invalid patch connections')

export type Project = z.infer<typeof projectSchema>
export type BoardModule = z.infer<typeof moduleSchema>
export type Kind = BoardModule['kind']
export type Synth = z.infer<typeof synthSchema>
export type Drums = z.infer<typeof drumSchema>
export type Tab = z.infer<typeof tabSchema>
export type Note = z.infer<typeof noteSchema>
export type RecorderModule = z.infer<typeof recorderSchema>
export type Source = Synth | Drums | Tab
export type Clip = z.infer<typeof clipSchema>
export type Track = z.infer<typeof trackSchema>
export type MidiNote = z.infer<typeof noteEvent>
export type DrumHit = z.infer<typeof drumEvent>
export type AudioClip = Extract<Clip, { kind: 'audio' }>
export type AuxInput = 'clock' | 'note'
export type Port = { module: string; track?: number; aux?: AuxInput }
export type Point = { x: number; y: number }

export function moduleSize(m: BoardModule) {
  const size = SIZES[m.kind]
  if (m.kind !== 'recorder') return size
  return { w: size.w, h: size.h + (m.tracks.length - DEFAULT_TRACKS) * TRACK_HEIGHT }
}

export function emptyTrack(): Track {
  return { source: null, clip: null, armed: false, mute: false, solo: false, volume: 0.85 }
}

export function uniqueModuleName(modules: BoardModule[], base: string) {
  const names = new Set(modules.map((m) => m.name))
  let name = base
  for (let n = 2; names.has(name); n++) name = base.slice(0, 44) + ' ' + n
  return name
}

export function canTrimRecorder(m: RecorderModule) {
  const last = m.tracks[m.tracks.length - 1]
  return m.tracks.length > DEFAULT_TRACKS && !last.clip && !last.source
}

export function resizeRecorder(project: Project, id: string, direction: 1 | -1): Project {
  const recorder = project.modules.find((m) => m.id === id)
  if (recorder?.kind !== 'recorder') return project
  if (direction === 1 ? recorder.tracks.length >= MAX_TRACKS : !canTrimRecorder(recorder)) return project

  const tracks = direction === 1 ? [...recorder.tracks, emptyTrack()] : recorder.tracks.slice(0, -1)
  // Keep generated names (including numbered copies) in sync with the row count.
  const generated = recorder.name.match(/^(\d+)-Track Recorder(?: (?:copy|\d+))*$/)
  const name =
    Number(generated?.[1]) === recorder.tracks.length
      ? uniqueModuleName(project.modules, recorder.name.replace(/^\d+/, String(tracks.length)))
      : recorder.name

  // Make room for a new row without covering the notepad or any cards below it.
  // Moving the affected stack in the same edit makes Undo restore the layout too.
  const shift = new Set<BoardModule>()
  if (direction === 1) {
    const pending: BoardModule[] = [recorder]
    for (const card of pending) {
      const { w, h } = moduleSize(card)
      const bottom = card.y + h
      for (const m of project.modules) {
        if (m === recorder || shift.has(m)) continue
        const below =
          m.y >= bottom && m.y < bottom + TRACK_HEIGHT && m.x < card.x + w && m.x + moduleSize(m).w > card.x
        const attached = card !== recorder && m.kind === 'note' && m.target === card.id
        if (below || attached) {
          shift.add(m)
          pending.push(m)
        }
      }
    }
  }
  return {
    ...project,
    modules: project.modules.map((m) => {
      if (m === recorder) return { ...recorder, name, tracks }
      return shift.has(m) ? { ...m, y: Math.min(1000000, m.y + TRACK_HEIGHT) } : m
    }),
  }
}

export function defaultPattern() {
  return [
    [0, 3, 6, 8, 10],
    [4, 12],
    [0, 2, 4, 6, 8, 10, 12, 14, 15],
    [4, 11, 12],
  ].map((row) => Array.from({ length: DRUM_STEPS }, (_, i) => row.includes(i)))
}
export function createModule(kind: Kind, x: number, y: number): BoardModule {
  const common = { id: uid(), x, y, name: NAMES[kind] }
  switch (kind) {
    case 'synth':
      return {
        ...common,
        kind,
        volume: 0.74,
        patch: { wave: 'sine', attack: 0.18, cutoff: 0.67, release: 0.37 },
        octave: 3,
        arp: false,
      }
    case 'drums':
      return { ...common, kind, volume: 0.71, kit: 'Studio', pattern: defaultPattern(), swing: 0.12 }
    case 'tab':
      return { ...common, kind, volume: 0.78, ...newTab() }
    case 'recorder':
      return { ...common, kind, tracks: Array.from({ length: DEFAULT_TRACKS }, emptyTrack) }
    case 'note':
      return { ...common, kind, text: '', color: 'lemon', handwriting: true }
    case 'clock':
      return { ...common, kind, rate: 1 }
  }
}

export function newProject(blank = false): Project {
  const project: Project = {
    version: 1,
    title: blank ? 'Untitled project' : 'Midnight Loop',
    tempo: 108,
    bars: 4,
    loop: true,
    click: false,
    modules: [],
    strokes: [],
  }
  if (blank) return project
  const synth = createModule('synth', 34, 0) as Synth
  const drums = createModule('drums', 0, 332) as Drums
  const recorder = createModule('recorder', 662, 46) as RecorderModule
  const note = createModule('note', 730, 432) as Note
  note.text = 'Am7 → Dm7 → G7 → Cmaj7\n\nBring the drums in on bar 2\nTry a softer lead sound'
  const notes: MidiNote[] = []
  const chords = [
    [45, 52, 55, 60, 64],
    [50, 53, 57, 60, 65],
    [43, 50, 53, 59, 62],
    [48, 52, 55, 59, 64],
  ]
  chords.forEach((chord, bar) => {
    const motif = bar % 2 ? [0, 2, 3, 1, 4, 3, 2] : [0, 1, 2, 3, 4, 2, 3]
    motif.forEach((position, n) => {
      const at = [0, 0.5, 1, 1.5, 2, 2.75, 3.25][n]
      notes.push({
        key: chord[position],
        at: bar * 4 + at,
        length: [1.4, 0.45, 0.46, 0.44, 0.65, 0.4, 0.62][n],
        velocity: n === 0 ? 0.88 : 0.7,
      })
    })
  })
  recorder.tracks[0] = {
    ...emptyTrack(),
    source: synth.id,
    armed: true,
    clip: { kind: 'synth', notes, patch: synth.patch },
  }
  recorder.tracks[1].source = drums.id
  project.modules = [synth, drums, recorder, note]
  return project
}

export function isSource(m: BoardModule): m is Source {
  return m.kind === 'synth' || m.kind === 'drums' || m.kind === 'tab'
}
export function findSource(project: Project, id: string | null): Source | undefined {
  return project.modules.find((m): m is Source => m.id === id && isSource(m))
}

export function mapTracks(
  p: Project,
  edit: (track: Track, index: number, recorder: RecorderModule) => Track,
): Project {
  return {
    ...p,
    modules: p.modules.map((m) =>
      m.kind !== 'recorder' ? m : { ...m, tracks: m.tracks.map((t, i) => edit(t, i, m)) },
    ),
  }
}

export function setInput(p: Project, port: Port, source: string | null) {
  if (source && source !== 'mic' && !findSource(p, source)) return p
  return mapTracks(p, (track, i, r) =>
    r.id !== port.module || port.track !== i
      ? track
      : {
          ...track,
          source,
          armed: !!source,
          liveDrums: source === track.source ? track.liveDrums : undefined,
        },
  )
}

export function removeModule(p: Project, id: string): Project {
  const modules = p.modules
    .filter((m) => m.id !== id)
    .map((m) => {
      if (m.kind === 'note' && m.target === id) return { ...m, target: undefined }
      if (isSource(m) && m.clock === id) return { ...m, clock: undefined }
      return m
    })
  return mapTracks({ ...p, modules }, (t) =>
    t.source === id ? { ...t, source: null, armed: false, liveDrums: undefined } : t,
  )
}

export function clockRate(p: Project, instrument?: Source) {
  const clock = instrument?.clock && p.modules.find((m) => m.id === instrument.clock)
  return clock && clock.kind === 'clock' ? clock.rate : 1
}

export function drumBars(drums: Drums) {
  return drums.pattern[0].length / DRUM_STEPS
}

export function resizeDrumLoop(project: Project, id: string, direction: 1 | -1) {
  const drum = findSource(project, id)
  if (drum?.kind !== 'drums') return project
  const bars = drumBars(drum)
  if (direction === 1 ? bars === MAX_BARS : bars === 1) return project
  const next =
    direction === 1 ? (bars === 1 ? DRUM_GROUP : bars + DRUM_GROUP) : Math.max(1, bars - DRUM_GROUP)
  const pattern = drum.pattern.map((row) => {
    if (next < bars) return row.slice(0, next * DRUM_STEPS)
    if (bars === 1) return Array.from({ length: next * DRUM_STEPS }, (_, i) => row[i % DRUM_STEPS])
    return row.concat(row.slice(-DRUM_GROUP * DRUM_STEPS))
  })
  // Keep any longer arrangement intact. At half speed each drum bar needs
  // two transport bars, up to the maximum project length.
  const needed = Math.max(next, next / clockRate(project, drum))
  const updated = {
    ...project,
    bars: next > bars ? clamp(needed, project.bars, MAX_BARS) : project.bars,
    modules: project.modules.map((m) => (m === drum ? { ...drum, pattern } : m)),
  }
  if (next < bars) return updated
  // An existing drum take would otherwise hide the new bars. Keep its hits
  // intact so the player can switch back from the track menu.
  return mapTracks(updated, (t) =>
    t.source === id && t.clip?.kind === 'drums' ? { ...t, liveDrums: true } : t,
  )
}

export function playsPattern(t: Track, source: Source | undefined, recording: boolean) {
  return (
    (source?.kind === 'drums' || source?.kind === 'tab') &&
    (!t.clip ||
      (recording && t.armed) ||
      (source.kind === 'drums' && t.clip.kind === 'drums' && !!t.liveDrums))
  )
}

export function drumHits(drums: Drums, bars: number, rate = 1): DrumHit[] {
  const hits: DrumHit[] = []
  for (let step = 0; step < bars * DRUM_STEPS * rate; step++) {
    drums.pattern.forEach((row, lane) => {
      if (row[step % row.length]) hits.push({ at: (step + (step % 2) * drums.swing) / (4 * rate), lane })
    })
  }
  return hits
}

export function portLocation(m: BoardModule, input?: number | AuxInput): Point {
  if (typeof input === 'number') return { x: m.x, y: m.y + 116 + input * TRACK_HEIGHT }
  if (input === 'note') return { x: m.x, y: m.y + 30 }
  const offset = { synth: 108, drums: 100, tab: 176, note: 94, clock: 188, recorder: 0 }
  return { x: m.x + (input ? 0 : SIZES[m.kind].w), y: m.y + offset[m.kind] }
}

export function allAudio(p: Project) {
  const assets = new Set<string>()
  for (const m of p.modules)
    if (m.kind === 'recorder') {
      for (const track of m.tracks) if (track.clip?.kind === 'audio') assets.add(track.clip.asset)
    }
  return assets
}
