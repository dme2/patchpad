import { Copy, Ellipsis, GripVertical, Pencil, Trash2, Unplug } from 'lucide-react'
import type { ReactNode } from 'react'
import { COLORS, portLocation, SIZES, type AuxInput, type BoardModule } from '../../shared/model.ts'
import { connectionFor, portKey, unplug } from '../../shared/wiring.ts'
import { Glyph, Item, Level, Pop, tint, useMode, useStudio } from './controls'

export function ModuleShell({
  module: m,
  children,
  controls,
  menu,
}: {
  module: BoardModule
  children: ReactNode
  controls?: ReactNode
  menu?: (close: () => void) => ReactNode
}) {
  const { beginDrag, rename, remove, duplicate, change, moving, focusSynth, project, wire } = useStudio()
  const engine = useMode()
  const source = m.kind === 'synth' || m.kind === 'drums'
  const showClockInput = source && project.modules.some((o) => o.kind === 'clock')
  const showNoteInput =
    m.kind !== 'note' &&
    project.modules.some((o) => o.kind === 'note' && (o.target === m.id || o.id === wire?.module))
  return (
    <section
      aria-label={m.name}
      data-module={m.id}
      data-kind={m.kind}
      className={
        'module ' + m.kind + (m.kind === 'note' ? ' ' + m.color : '') + (moving === m.id ? ' moving' : '')
      }
      style={{ ...tint(m.kind), left: m.x, top: m.y, width: SIZES[m.kind].w, height: SIZES[m.kind].h }}
      onPointerDownCapture={() => {
        if (m.kind === 'synth') focusSynth(m.id)
      }}
    >
      <header className="module-head" onPointerDown={(e) => beginDrag(e, m)}>
        <div className="module-glyph">
          <Glyph kind={m.kind} size={21} />
        </div>
        <h2 onDoubleClick={() => rename(m.id)} title={m.name}>
          {m.name}
        </h2>
        <div className="grip">
          <GripVertical size={15} />
        </div>
        <div className="module-actions" onPointerDown={(e) => e.stopPropagation()}>
          {source && (
            <Level
              label={m.name}
              value={m.volume}
              onChange={(value) => change(m.id, { volume: value }, 'volume' + m.id)}
            />
          )}
          {controls}
          <Pop
            label={m.name + ' menu'}
            className="icon-button more"
            content={(close) => (
              <>
                {menu?.(close)}
                <Item
                  icon={<Pencil />}
                  onClick={() => {
                    close()
                    rename(m.id)
                  }}
                >
                  Rename
                </Item>
                <Item
                  icon={<Copy />}
                  disabled={engine.locked}
                  onClick={() => {
                    close()
                    duplicate(m)
                  }}
                >
                  Duplicate
                </Item>
                <div className="rule" />
                <Item
                  icon={<Trash2 />}
                  danger
                  disabled={engine.locked}
                  onClick={() => {
                    close()
                    remove(m.id)
                  }}
                >
                  Remove
                </Item>
              </>
            )}
          >
            <Ellipsis size={20} />
          </Pop>
        </div>
      </header>
      {children}
      {m.kind !== 'recorder' && <Jack module={m} color={COLORS[m.kind]} />}
      {showClockInput && <Jack module={m} aux="clock" color={COLORS.clock} />}
      {showNoteInput && <Jack module={m} aux="note" color={COLORS.note} />}
    </section>
  )
}

export function Jack({
  module: m,
  track,
  aux,
  color,
}: {
  module: BoardModule
  track?: number
  aux?: AuxInput
  color?: string
}) {
  const { startWire, wire, portClick, project, edit } = useStudio()
  const out = track === undefined && !aux
  const top = portLocation(m, aux ?? track).y - m.y
  const port = { module: m.id, track, aux }
  const label =
    aux === 'note'
      ? 'Attach note to ' + m.name
      : aux === 'clock'
        ? m.name + ' clock input'
        : track !== undefined
          ? 'Track ' + (track + 1) + ' input'
          : m.kind === 'note'
            ? m.name + ' attachment'
            : m.name + ' output'
  const selected = wire && portKey(wire) === portKey(port)
  const valid = wire && !!connectionFor(project, wire, port)
  const connected =
    track !== undefined
      ? !!color
      : aux === 'clock'
        ? (m.kind === 'synth' || m.kind === 'drums') && !!m.clock
        : aux === 'note'
          ? project.modules.some((o) => o.kind === 'note' && o.target === m.id)
          : m.kind === 'note'
            ? !!m.target
            : m.kind === 'clock'
              ? project.modules.some((o) => (o.kind === 'synth' || o.kind === 'drums') && o.clock === m.id)
              : project.modules.some((r) => r.kind === 'recorder' && r.tracks.some((t) => t.source === m.id))
  const hint =
    m.kind === 'note'
      ? 'Drag to a module to attach this note'
      : m.kind === 'clock' && out
        ? 'Patch to a drum machine or synth arpeggiator'
        : 'Drag or click to patch'
  return (
    <>
      {aux && valid && (
        <div
          aria-hidden="true"
          className="patch-area"
          data-port={portKey(port)}
          style={{ color }}
          onClick={() => portClick(port)}
        />
      )}
      <button
        type="button"
        aria-label={label}
        title={label + ' · ' + hint + (connected ? ' · Right-click to disconnect' : '')}
        className={[
          'port',
          out ? 'output' : 'input',
          aux || m.kind === 'note' || m.kind === 'clock' ? 'aux' : '',
          selected ? 'selected' : '',
          valid ? 'valid' : '',
          connected ? 'linked' : '',
        ].join(' ')}
        style={{ top: top - 1, color: color || '#a6a7ac' }}
        data-port={portKey(port)}
        onPointerDown={(e) => startWire(e, port)}
        onClick={(e) => {
          if (e.detail === 0) portClick(port)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          if (connected) edit((p) => unplug(p, port))
        }}
      >
        <span />
        {selected && connected && <Unplug size={12} />}
      </button>
    </>
  )
}
