import {
  clamp,
  findSource,
  setInput,
  type AuxInput,
  type BoardModule,
  type Point,
  type Port,
  type Project,
} from './model.ts'

export const inlet = (port: Port) => port.aux ?? port.track
export const portKey = (port: Port) => port.module + ':' + (inlet(port) ?? 'out')
export type Connection = { source: BoardModule; target: BoardModule; input: number | AuxInput }

export function connections(p: Project): Connection[] {
  const result: Connection[] = []
  const byId = new Map(p.modules.map((m) => [m.id, m]))
  for (const m of p.modules) {
    if (m.kind === 'recorder') {
      m.tracks.forEach((track, input) => {
        const source = track.source && byId.get(track.source)
        if (source) result.push({ source, target: m, input })
      })
    } else if (m.kind === 'note' && m.target) {
      const target = byId.get(m.target)
      if (target) result.push({ source: m, target, input: 'note' })
    } else if ((m.kind === 'synth' || m.kind === 'drums') && m.clock) {
      const source = byId.get(m.clock)
      if (source) result.push({ source, target: m, input: 'clock' })
    }
  }
  return result
}

// Both drag directions and two-tap patching resolve to the same typed connection.
export function connectionFor(p: Project, a: Port, b: Port): Connection | undefined {
  const [output, dest] = inlet(a) === undefined ? [a, b] : [b, a]
  const input = inlet(dest)
  if (input === undefined || inlet(output) !== undefined || a.module === b.module) return
  const source = p.modules.find((m) => m.id === output.module)
  const target = p.modules.find((m) => m.id === dest.module)
  if (!source || !target) return
  if (input === 'note') {
    if (source.kind !== 'note' || target.kind === 'note') return
  } else if (input === 'clock') {
    if (source.kind !== 'clock' || !findSource(p, target.id)) return
  } else if (target.kind !== 'recorder' || !target.tracks[input] || !findSource(p, source.id)) return
  return { source, target, input }
}

export function setConnection(p: Project, { source, target, input }: Connection, active: boolean): Project {
  if (typeof input === 'number')
    return setInput(p, { module: target.id, track: input }, active ? source.id : null)
  return {
    ...p,
    modules: p.modules.map((m) => {
      if (input === 'note' && m.kind === 'note' && m.id === source.id)
        return { ...m, target: active ? target.id : undefined }
      if (input === 'clock' && (m.kind === 'synth' || m.kind === 'drums') && m.id === target.id)
        return { ...m, clock: active ? source.id : undefined }
      return m
    }),
  }
}

export function unplug(p: Project, port: Port) {
  if (port.track !== undefined) return setInput(p, port, null)
  const links = connections(p).filter((c) =>
    port.aux ? c.target.id === port.module && c.input === port.aux : c.source.id === port.module,
  )
  return links.reduce((next, c) => setConnection(next, c, false), p)
}

// Keep an attached note's offset when moving its subject. Dragging the note
// itself simply changes the offset. Preview and commit use the same transform.
export function moveWithNotes(modules: BoardModule[], original: BoardModule, place: Point) {
  return modules.map((m) => {
    if (m.id === original.id) return { ...m, x: place.x, y: place.y }
    if (m.kind !== 'note' || m.target !== original.id) return m
    return {
      ...m,
      x: clamp(m.x + place.x - original.x, -999999, 999999),
      y: clamp(m.y + place.y - original.y, -999999, 999999),
    }
  })
}
