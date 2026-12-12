import { memo, useState, type PointerEvent as ReactPointer } from 'react'
import { Check, Eraser, Pencil } from 'lucide-react'
import {
  clamp,
  INKS,
  MAX_POINTS,
  MAX_STROKES,
  MAX_PATH,
  uid,
  type Point,
  type Stroke,
} from '../../shared/model.ts'
import { toWorld, type View } from '../geometry'
import type { Session } from '../session'
import { IconButton } from './controls'

type InkMode = 'draw' | 'erase' | null
export type InkSettings = { mode: InkMode; color: Stroke['ink']; size: Stroke['size'] }
export const initialInk: InkSettings = { mode: null, color: INKS[0], size: 2.5 }

function path(points: Stroke['points']) {
  const [x, y] = points[0]
  if (points.length === 1) return 'M' + x + ' ' + y + 'h0.01'
  const commands = ['M' + x + ' ' + y]
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b] = points[i],
      [c, d] = points[i + 1]
    commands.push('Q' + a + ' ' + b + ' ' + (a + c) / 2 + ' ' + (b + d) / 2)
  }
  commands.push('L' + points.at(-1)!.join(' '))
  return commands.join('')
}

const Line = memo(function Line({ line }: { line: Stroke }) {
  const data = path(line.points)
  return (
    <g data-stroke={line.id}>
      <path d={data} stroke={line.ink} strokeWidth={line.size} />
      <path
        className="erase-hit"
        d={data}
        stroke="transparent"
        strokeWidth="18"
        vectorEffect="non-scaling-stroke"
      />
    </g>
  )
})

export function Sketch({ strokes, draft }: { strokes: Stroke[]; draft?: Stroke }) {
  return (
    <svg
      className="sketch"
      width="1"
      height="1"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-label="Whiteboard sketch"
    >
      {strokes.map((line) => (
        <Line key={line.id} line={line} />
      ))}
      {draft && <Line line={draft} />}
    </svg>
  )
}

export function useInk(session: Session, toast: (s: string) => void) {
  const [settings, setSettings] = useState(initialInk)
  const [draft, setDraft] = useState<Stroke>()
  const clear = () => setSettings((s) => ({ ...s, mode: null }))
  function begin(e: ReactPointer, view: View, origin: Point) {
    const { mode, color, size } = settings
    if (!mode) return
    const point = (ev: { clientX: number; clientY: number }): [number, number] => {
      const pos = toWorld(view, { x: ev.clientX - origin.x, y: ev.clientY - origin.y })
      const round = (n: number) => Math.round(clamp(n, -999999, 999999) * 10) / 10
      return [round(pos.x), round(pos.y)]
    }
    const lines = session.project.strokes
    const remaining = MAX_POINTS - lines.reduce((count, line) => count + line.points.length, 0)
    if (mode === 'draw' && (remaining <= 0 || lines.length >= MAX_STROKES)) {
      toast('This board is full. Erase a few strokes to continue drawing.')
      return
    }
    const line: Stroke = { id: uid(), ink: color, size, points: [point(e)] }
    const erase = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y)?.closest('g[data-stroke]')?.getAttribute('data-stroke')
      if (hit) session.edit((p) => ({ ...p, strokes: p.strokes.filter((l) => l.id !== hit) }), 'erase')
    }
    const id = e.pointerId
    if (mode === 'draw') setDraft({ ...line })
    else erase(e.clientX, e.clientY)
    e.currentTarget.setPointerCapture(id)
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      if (mode === 'erase') {
        erase(ev.clientX, ev.clientY)
        return
      }
      const [x, y] = point(ev)
      const [px, py] = line.points.at(-1)!
      if (Math.hypot(px - x, py - y) * view.zoom < 1.5 || line.points.length >= Math.min(remaining, MAX_PATH))
        return
      line.points.push([x, y])
      setDraft({ ...line })
    }
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (mode === 'draw' && ev.type !== 'pointercancel') {
        move(ev)
        session.edit((p) => ({ ...p, strokes: [...p.strokes, line] }))
        if (line.points.length === Math.min(remaining, MAX_PATH)) toast('Stroke saved at the drawing limit')
      }
      session.endGroup()
      setDraft(undefined)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  return { settings, setSettings, begin, draft, clear }
}
export type Drawing = ReturnType<typeof useInk>

export function PenButton({ ink, activate }: { ink: Drawing; activate: () => void }) {
  return (
    <IconButton
      label="Draw (Shift+D)"
      className={'tool pen' + (ink.settings.mode ? ' active' : '')}
      aria-pressed={!!ink.settings.mode}
      onClick={activate}
    >
      <Pencil size={20} />
    </IconButton>
  )
}

export function PenTools({ ink }: { ink: Drawing }) {
  const { mode, color, size } = ink.settings
  return (
    <div className="ink-options tool-box">
      {INKS.map((tone, i) => (
        <IconButton
          key={tone}
          label={['Graphite ink', 'Violet ink', 'Orange ink', 'Green ink', 'Blue ink'][i]}
          aria-pressed={color === tone && mode === 'draw'}
          onClick={() => ink.setSettings({ mode: 'draw', color: tone, size })}
        >
          <span style={{ background: tone }}>
            {color === tone && mode === 'draw' && <Check size={13} strokeWidth={3} />}
          </span>
        </IconButton>
      ))}
      <div className="v-rule" />
      <IconButton
        label={size === 2.5 ? 'Use thick line' : 'Use thin line'}
        onClick={() => ink.setSettings({ mode: 'draw', color, size: size === 2.5 ? 5 : 2.5 })}
      >
        <i style={{ width: size * 2.5, height: size * 2.5 }} />
      </IconButton>
      <IconButton
        label="Eraser"
        aria-pressed={mode === 'erase'}
        className={mode === 'erase' ? 'active' : ''}
        onClick={() => ink.setSettings({ mode: mode === 'erase' ? 'draw' : 'erase', color, size })}
      >
        <Eraser size={17} />
      </IconButton>
    </div>
  )
}
