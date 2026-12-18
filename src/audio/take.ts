import {
  clamp,
  clockRate,
  drumHits,
  findSource,
  mapTracks,
  MAX_EVENTS,
  type AudioClip,
  type MidiNote,
  type Project,
} from '../../shared/model.ts'
import { TAB_PATCH, tabNotes } from '../../shared/tab.ts'

export class Take {
  project: Project
  private live = new Map<string, { source: string; note: MidiNote }>()
  private finished = new Map<string, MidiNote[]>()
  constructor(project: Project) {
    this.project = project
  }
  noteOn(id: string, source: string, key: number, velocity: number, beat: number) {
    const at = Math.max(0, beat)
    if (at >= this.project.bars * 4) return
    this.live.set(id, { source, note: { at, key, velocity, length: 0.03 } })
  }
  noteOff(id: string, beat: number) {
    const held = this.live.get(id)
    if (!held) return
    this.live.delete(id)
    const { source, note } = held
    const list = this.finished.get(source) || []
    note.length = clamp(beat - note.at, 0.03, this.project.bars * 4 - note.at)
    list.push(note)
    this.finished.set(source, list)
  }
  preview(id: string, beat: number) {
    const events = [...(this.finished.get(id) || [])]
    for (const { source, note } of this.live.values())
      if (source === id) {
        events.push({ ...note, length: Math.max(0.03, beat - note.at) })
      }
    return events
  }
  finish(project: Project, until: number, mic?: AudioClip) {
    for (const id of this.live.keys()) this.noteOff(id, until)
    let changed = false
    const result = mapTracks(project, (current, i, recorder) => {
      const original = this.project.modules.find((m) => m.id === recorder.id)
      if (original?.kind !== 'recorder') return current
      const track = original.tracks[i]
      if (!track?.armed || !track.source || track.source !== current.source) return current
      if (track.source === 'mic' && mic) {
        changed = true
        return { ...current, clip: mic }
      }
      const input = findSource(this.project, track.source)
      if (input?.kind === 'tab') {
        const notes = tabNotes(input, this.project.bars, clockRate(this.project, input))
          .filter((n) => n.at < until)
          .map((n) => ({ ...n, length: Math.min(n.length, until - n.at) }))
        if (!notes.length) return current
        changed = true
        return { ...current, clip: { kind: 'synth', patch: TAB_PATCH, notes } }
      }
      if (input?.kind === 'synth') {
        const notes = this.finished.get(input.id)?.filter((n) => n.at < until)
        if (!notes?.length) return current
        const prior = track.clip?.kind === 'synth' ? track.clip.notes : []
        changed = true
        return {
          ...current,
          clip: {
            kind: 'synth',
            patch: input.patch,
            notes: [...prior, ...notes].sort((a, b) => a.at - b.at).slice(0, MAX_EVENTS),
          },
        }
      }
      if (input?.kind === 'drums' && until > 0) {
        changed = true
        return {
          ...current,
          liveDrums: undefined,
          clip: {
            kind: 'drums',
            kit: input.kit,
            hits: drumHits(input, this.project.bars, clockRate(this.project, input)).filter(
              (h) => h.at < until,
            ),
          },
        }
      }
      return current
    })
    return changed ? result : project
  }
}
