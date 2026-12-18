import {
  Copy,
  Ellipsis,
  GripVertical,
  LoaderCircle,
  Pencil,
  Play,
  Square,
  Trash2,
  Unplug,
} from 'lucide-react'
import type { ReactNode } from 'react'
import {
  COLORS,
  isSource,
  moduleSize,
  portLocation,
  type AuxInput,
  type BoardModule,
} from '../../shared/model.ts'
import { connectionFor, portKey, unplug } from '../../shared/wiring.ts'
import { Glyph, IconButton, Item, Level, Pop, tint, useMode, useModuleState, useStudio } from './controls'

function ModulePlay({ module: m }: { module: BoardModule }) {
  const { engine, project } = useStudio()
  const state = useModuleState(m.id)
  const running = state !== 'stopped'
  const label = (running ? 'Stop ' : 'Play ') + m.name
  const group = engine.groupFor(m.id)
  const linked = project.modules
    .filter((other) => other.id !== m.id && group?.has(other.id))
    .map((other) => other.name)
  return (
    <IconButton
      className="module-play"
      label={label}
      title={linked.length ? label + ' · Linked to ' + linked.join(', ') : label + ' only'}
      aria-pressed={running}
      disabled={engine.locked}
      onClick={() => engine.toggleModule(m.id)}
    >
      {state === 'loading' ? (
        <LoaderCircle size={16} className="spin" />
      ) : running ? (
        <Square size={14} fill="currentColor" />
      ) : (
        <Play size={15} fill="currentColor" />
      )}
    </IconButton>
  )
}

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
  const source = isSource(m)
  const { w, h } = moduleSize(m)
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
      style={{ ...tint(m.kind), left: m.x, top: m.y, width: w, height: h }}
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
          {(m.kind === 'drums' || m.kind === 'recorder' || m.kind === 'tab') && <ModulePlay module={m} />}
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
  const trackTitle = m.kind === 'recorder' && track !== undefined ? m.tracks[track]?.title : undefined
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
        ? isSource(m) && !!m.clock
        : aux === 'note'
          ? project.modules.some((o) => o.kind === 'note' && o.target === m.id)
          : m.kind === 'note'
            ? !!m.target
            : m.kind === 'clock'
              ? project.modules.some((o) => isSource(o) && o.clock === m.id)
              : project.modules.some((r) => r.kind === 'recorder' && r.tracks.some((t) => t.source === m.id))
  const hint =
    m.kind === 'note'
      ? 'Drag to a module to attach this note'
      : m.kind === 'clock' && out
        ? 'Patch to a drum machine, tab or synth arpeggiator'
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
        title={[label, trackTitle, hint, connected && 'Right-click to disconnect']
          .filter(Boolean)
          .join(' · ')}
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
