import {
  clamp,
  isSource,
  moduleSize,
  portLocation,
  type AuxInput,
  type BoardModule,
  type Point,
  type Port,
  type Project,
  type Stroke,
} from '../shared/model.ts'

export type View = Point & { zoom: number }
export type Extent = { w: number; h: number }
export function fit(modules: BoardModule[], area: Extent, strokes: Stroke[] = []): View {
  const pad = area.w > 800 ? Math.min(48, area.w * 0.038) : 22
  const top = Math.max(15, Math.min(48, (area.h - 500) * 0.16))
  const bottom = area.h < 640 ? 92 : 110
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  const include = (x: number, y: number) => {
    minX = Math.min(x, minX)
    maxX = Math.max(x, maxX)
    minY = Math.min(y, minY)
    maxY = Math.max(y, maxY)
  }
  for (const m of modules) {
    const { w, h } = moduleSize(m)
    include(m.x, m.y)
    include(m.x + w, m.y + h)
  }
  for (const line of strokes) for (const [x, y] of line.points) include(x, y)
  if (!Number.isFinite(minX))
    return { x: Math.round(area.w / 2), y: Math.round((area.h + top - bottom) / 2), zoom: 1 }
  const width = Math.max(maxX - minX, 1),
    height = Math.max(maxY - minY, 1)
  const natural = area.w > 1600 ? Math.min(1.25, area.w / 1550) : 1
  const zoom = clamp(Math.min((area.w - 2 * pad) / width, (area.h - top - bottom) / height, natural), 0.04, 2)
  return {
    x: Math.round((area.w - width * zoom) / 2 - minX * zoom),
    y: Math.round((area.h + top - bottom - height * zoom) / 2 - minY * zoom),
    zoom,
  }
}
export function toWorld(view: View, point: Point): Point {
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom }
}
export function scaleAt(view: View, factor: number, point: Point): View {
  const focus = toWorld(view, point)
  const zoom = clamp(view.zoom * factor, 0.04, 2.5)
  return { x: point.x - focus.x * zoom, y: point.y - focus.y * zoom, zoom }
}
export function cable(a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  if (dx < 20) {
    const reach = Math.min(175, Math.max(60, Math.abs(dy) * 0.45))
    const mid = Math.abs(dy) < 70 ? Math.max(a.y, b.y) + 100 : (a.y + b.y) / 2
    const side = Math.sign(mid - a.y) || 1
    return (
      'M ' +
      a.x +
      ' ' +
      a.y +
      ' C ' +
      (a.x + reach) +
      ' ' +
      a.y +
      ' ' +
      (a.x + reach) +
      ' ' +
      mid +
      ' ' +
      (a.x + dx / 2) +
      ' ' +
      mid +
      ' S ' +
      (b.x - reach) +
      ' ' +
      (b.y - 3 * side) +
      ' ' +
      b.x +
      ' ' +
      b.y
    )
  }
  const bend = Math.min(dx * 0.58, 100 + Math.abs(dy) * 0.24)
  const sag = Math.min(65, dx * 0.11) * Math.max(0, 1 - Math.abs(dy) / 120)
  return (
    'M ' +
    a.x +
    ' ' +
    a.y +
    ' C ' +
    (a.x + bend) +
    ' ' +
    (a.y + sag) +
    ' ' +
    (b.x - bend) +
    ' ' +
    (b.y + sag) +
    ' ' +
    b.x +
    ' ' +
    b.y
  )
}
// Patch leads leave the source to the right and enter their destination on
// the left. When boards are reversed, route through the nearest open gap.
export function patchCable(
  source: BoardModule,
  recorder: BoardModule,
  input: number | AuxInput,
  modules: BoardModule[],
) {
  const a = portLocation(source),
    b = portLocation(recorder, input)
  const track = typeof input === 'number' ? input : input === 'clock' ? 1 : 0
  const middle = modules.filter(
    (m) => m.id !== source.id && m.id !== recorder.id && m.x > a.x && m.x + moduleSize(m).w < b.x,
  )
  const blocked = middle.some(
    (m) => m.y < Math.max(a.y, b.y) + 12 && m.y + moduleSize(m).h > Math.min(a.y, b.y) - 12,
  )
  if (b.x - a.x >= 20 && !blocked) return cable(a, b)

  const reach = 32 + track * 4
  const x1 = a.x + reach,
    x2 = b.x - reach
  const sign = Math.sign(x2 - x1) || 1
  const bound = modules.filter((m) => m.x < Math.max(x1, x2) && m.x + moduleSize(m).w > Math.min(x1, x2))
  const pad = 23 + track * 5
  const options = [(a.y + b.y) / 2]
  for (const m of bound) options.push(m.y - pad, m.y + moduleSize(m).h + pad)
  const top = Math.max(source.y, recorder.y)
  const bottom = Math.min(source.y + moduleSize(source).h, recorder.y + moduleSize(recorder).h)
  if (top > bottom + 14) options.unshift((top + bottom) / 2)
  const cost = (y: number) => {
    let sum = Math.abs(y - a.y) + Math.abs(y - b.y)
    for (const m of bound) {
      if (y > m.y - 10 && y < m.y + moduleSize(m).h + 10) sum += 5000
    }
    return sum
  }
  let mid = options[0],
    best = cost(mid)
  for (const y of options.slice(1)) {
    const score = cost(y)
    if (score < best) {
      mid = y
      best = score
    }
  }
  const d1 = Math.sign(mid - a.y),
    d2 = Math.sign(mid - b.y)
  const r1 = Math.min(reach, Math.abs(mid - a.y) / 2),
    r2 = Math.min(reach, Math.abs(mid - b.y) / 2)
  const c1 = Math.min(r1, Math.abs(x2 - x1) / 2),
    c2 = Math.min(r2, Math.abs(x2 - x1) / 2)
  return [
    'M',
    a.x,
    a.y,
    'C',
    a.x + reach * 0.6,
    a.y,
    x1,
    a.y + d1 * r1 * 0.35,
    x1,
    a.y + d1 * r1,
    'V',
    mid - d1 * c1,
    'Q',
    x1,
    mid,
    x1 + sign * c1,
    mid,
    'H',
    x2 - sign * c2,
    'Q',
    x2,
    mid,
    x2,
    mid - d2 * c2,
    'V',
    b.y + d2 * r2,
    'C',
    x2,
    b.y + d2 * r2 * 0.35,
    b.x - reach * 0.6,
    b.y,
    b.x,
    b.y,
  ].join(' ')
}

export function portAt(p: Project, port: Port): Point | undefined {
  const m = p.modules.find((m) => m.id === port.module)
  if (port.track !== undefined && (m?.kind !== 'recorder' || !m.tracks[port.track])) return
  if (m) return portLocation(m, port.aux ?? port.track)
}
export function positionFor(modules: BoardModule[], m: BoardModule, view: View, area: Extent) {
  const center = toWorld(view, { x: area.w / 2, y: (area.h - 65) / 2 })
  const { w, h } = moduleSize(m)
  const start = { x: Math.round(center.x - w / 2), y: Math.round(center.y - h / 2) }
  const gap = 38
  const available = (p: Point) =>
    !modules.some(
      (o) =>
        p.x + w + gap > o.x &&
        p.x < o.x + moduleSize(o).w + gap &&
        p.y + h + gap > o.y &&
        p.y < o.y + moduleSize(o).h + gap,
    )
  if (available(start)) return start
  const sources = modules.filter(isSource)
  const recorder = modules.find((o) => o.kind === 'recorder')
  const preferred: Point[] = []
  if (m.kind === 'clock' && sources.length) {
    const left = Math.min(...sources.map((o) => o.x))
    const top = Math.min(...sources.map((o) => o.y))
    const bottom = Math.max(...sources.map((o) => o.y + moduleSize(o).h))
    preferred.push({ x: left - 128 - w, y: Math.round((top + bottom - h) / 2) })
  }
  if (m.kind === 'recorder' && sources.length) {
    preferred.push({
      x: Math.max(...sources.map((o) => o.x + moduleSize(o).w)) + 164,
      y: Math.min(...sources.map((o) => o.y)) + 46,
    })
  }
  if (isSource(m)) {
    if (!sources.length && recorder) preferred.push({ x: recorder.x - 164 - w, y: recorder.y - 46 })
    for (const source of sources) {
      const x = source.x + moduleSize(source).w - w
      const above = { x, y: source.y - h - 44 }
      const below = { x, y: source.y + moduleSize(source).h + 44 }
      preferred.push(...(m.kind === 'synth' ? [above, below] : [below, above]))
    }
  }
  if (m.kind === 'note' && recorder)
    preferred.push({ x: recorder.x + 68, y: recorder.y + moduleSize(recorder).h + 44 })
  const preferredSpot = preferred.find(available)
  // A wide canvas often has more room beside an existing instrument stack.
  if (m.kind === 'tab' && sources.length >= 2) {
    const left = Math.min(...sources.map((o) => o.x))
    const top = Math.min(...sources.map((o) => o.y))
    const bottom = Math.max(...sources.map((o) => o.y + moduleSize(o).h))
    const side = { x: left - w - 80, y: Math.round((top + bottom - h) / 2) }
    const scale = (pt: Point) => fit([...modules, { ...m, ...pt }], area).zoom
    if (available(side) && (!preferredSpot || scale(side) > scale(preferredSpot))) return side
  }
  if (preferredSpot) return preferredSpot
  const candidates = modules
    .flatMap((o) => [
      { x: o.x + moduleSize(o).w + gap, y: o.y },
      { x: o.x - w - gap, y: o.y },
      { x: o.x, y: o.y + moduleSize(o).h + gap },
      { x: o.x, y: o.y - h - gap },
    ])
    .filter(available)
  const score = (p: Point) => Math.hypot(p.x - start.x, (p.y - start.y) * 1.2)
  return candidates.sort((a, b) => score(a) - score(b))[0] || start
}
