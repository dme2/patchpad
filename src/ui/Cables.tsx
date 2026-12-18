import { COLORS, MAX_TRACKS, moduleSize, portLocation, type Point } from '../../shared/model.ts'
import { connections, inlet, setConnection, type Connection } from '../../shared/wiring.ts'
import { cable, portAt, patchCable } from '../geometry'
import { useStudio } from './controls'

function Lead({ link, d, compact = false }: { link: Connection; d: string; compact?: boolean }) {
  const { edit, toast, engine } = useStudio()
  const { source, target, input } = link
  const title =
    target.kind === 'recorder' && typeof input === 'number' ? target.tracks[input].title : undefined
  const disconnect = () => {
    if (engine.locked) return toast('Finish the take before repatching.')
    edit((p) => setConnection(p, link, false))
    toast(input === 'note' ? 'Note detached' : 'Cable disconnected')
  }
  const label =
    'Disconnect ' +
    source.name +
    ' from ' +
    target.name +
    (typeof input === 'number' ? ' track ' + (input + 1) : '') +
    (title ? ' · ' + title : '')
  return (
    <g
      className={'cable' + (input === 'note' ? ' attachment' : '')}
      style={{ color: COLORS[source.kind] }}
      role="button"
      aria-label={label}
      tabIndex={0}
      onClick={disconnect}
      onKeyDown={(e) => {
        if (e.key === 'Enter') disconnect()
      }}
    >
      <title>{label}</title>
      {!compact && <path d={d} className="wire-shadow" transform="translate(0 2)" />}
      <path d={d} className="wire-core" />
      {!compact && <path d={d} className="wire-highlight" transform="translate(0 -1)" />}
      <path d={d} className="wire-hit" />
    </g>
  )
}
const key = (c: Connection) => c.source.id + ':' + c.target.id + ':' + c.input

export function Cables({ end }: { end?: Point }) {
  const { project, wire } = useStudio()
  const start = wire && portAt(project, wire)
  const from = wire && project.modules.find((m) => m.id === wire.module)
  return (
    <svg className="cables" width="1" height="1">
      {connections(project).map((link) => (
        <Lead
          key={key(link)}
          link={link}
          d={patchCable(link.source, link.target, link.input, project.modules)}
        />
      ))}
      {wire && start && end && (
        <path
          className="wire-core pending"
          d={inlet(wire) === undefined ? cable(start, end) : cable(end, start)}
          style={{
            color: wire.aux
              ? COLORS[wire.aux]
              : from && inlet(wire) === undefined
                ? COLORS[from.kind]
                : '#787982',
          }}
        />
      )}
    </svg>
  )
}

export function StackCables({ width }: { width: number }) {
  const { project } = useStudio()
  let offset = 25
  const offsets = new Map(
    project.modules.map((m) => {
      const { w, h } = moduleSize(m)
      const scale = Math.min(1, (width - 40) / w)
      const left = (width - w * scale) / 2,
        top = offset
      offset += h * scale + 28
      return [m.id, { left, top, scale, bottom: offset - 28 }]
    }),
  )
  return (
    <svg className="cables stacked-cables" width="1" height="1">
      {connections(project).map((link) => {
        const { source, target, input } = link
        const a = offsets.get(source.id)!,
          b = offsets.get(target.id)!
        const startY = a.top + (portLocation(source).y - source.y) * a.scale
        const endY = b.top + (portLocation(target, input).y - target.y) * b.scale
        const dir = startY < endY ? 1 : -1
        const lane = typeof input === 'number' ? input : input === 'clock' ? MAX_TRACKS : MAX_TRACKS + 1
        const mid = (dir === 1 ? a.bottom + 14 : a.top - 14) + ((lane % 3) - 1) * 4
        const margin = Math.max(5, (width - 540) / 2 - 20) + lane * 1.4,
          right = width - margin
        const d = [
          'M',
          width - a.left,
          startY,
          'Q',
          right,
          startY,
          right,
          startY + 10 * dir,
          'V',
          mid - 8 * dir,
          'Q',
          right,
          mid,
          right - 8,
          mid,
          'H',
          margin + 8,
          'Q',
          margin,
          mid,
          margin,
          mid + 8 * dir,
          'V',
          endY - 10 * dir,
          'Q',
          margin,
          endY,
          b.left,
          endY,
        ].join(' ')
        return <Lead key={key(link)} link={link} d={d} compact />
      })}
    </svg>
  )
}
