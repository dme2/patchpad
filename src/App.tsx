import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointer,
} from 'react'
import { Check, LoaderCircle, Plus } from 'lucide-react'
import {
  clamp,
  createModule,
  DEFAULT_TRACKS,
  findSource,
  mapTracks,
  MAX_MODULES,
  moduleSize,
  NAMES,
  removeModule,
  uid,
  uniqueModuleName,
  type BoardModule,
  type Kind,
  type Point,
  type Port,
  type Project,
  type Track,
} from '../shared/model.ts'
import { exportBoard, importBoard } from './backup'
import { Engine } from './audio/engine'
import { createProject, projectUrl, type Edit, type Session } from './session'
import { fit, portAt, positionFor, scaleAt, toWorld, type View } from './geometry'
import { cursor, Glyph, Modal, StudioProvider, tint } from './ui/controls'
import { Sketch, useInk } from './ui/Ink'
import { Cables, StackCables } from './ui/Cables'
import { connectionFor, inlet, moveWithNotes, portKey, setConnection } from '../shared/wiring.ts'
import { SynthCard, keyCodes } from './ui/Synth'
import { DrumsCard } from './ui/Drums'
import { TabCard } from './ui/TabEditor'
import { Recorder } from './ui/Recorder'
import { ClockCard, NoteCard } from './ui/Extras'
import { Dock, Header, Help, RenameDialog } from './ui/Chrome'
import { AudioDevicesDialog } from './ui/AudioDevices'
import { ProjectLibrary } from './ui/ProjectLibrary'
import { DeleteProjectDialog, type DeleteTarget } from './ui/DeleteProjectDialog'

function renderModule(m: BoardModule) {
  switch (m.kind) {
    case 'synth':
      return <SynthCard m={m} key={m.id} />
    case 'drums':
      return <DrumsCard m={m} key={m.id} />
    case 'tab':
      return <TabCard m={m} key={m.id} />
    case 'recorder':
      return <Recorder m={m} key={m.id} />
    case 'note':
      return <NoteCard m={m} key={m.id} />
    case 'clock':
      return <ClockCard m={m} key={m.id} />
  }
}
type DialogState =
  | { type: 'help' | 'rename' | 'save' | 'link' | 'projects'; id?: string }
  | { type: 'audio'; port?: Port }
  | { type: 'delete'; project: DeleteTarget }
type Surface = { w: number; h: number; left: number; top: number }
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
function follow(
  start: ReactPointer,
  move: (e: PointerEvent) => void,
  finish: (e: PointerEvent, cancelled: boolean) => void,
) {
  const id = start.pointerId
  const element = start.currentTarget
  element.setPointerCapture(id)
  const motion = (e: PointerEvent) => {
    if (e.pointerId === id) move(e)
  }
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return
    window.removeEventListener('pointermove', motion)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    finish(e, e.type === 'pointercancel')
  }
  window.addEventListener('pointermove', motion)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
}
function hitPort(point: Point): Port | undefined {
  const el = document.elementFromPoint(point.x, point.y)
  const key = el?.closest<HTMLElement>('[data-port]')?.dataset.port
  if (!key) return
  const [module, track] = key.split(':')
  if (track === 'note' || track === 'clock') return { module, aux: track }
  return { module, track: track === 'out' ? undefined : +track }
}
const local = (a: Surface, p: Point) => ({ x: p.x - a.left, y: p.y - a.top })
const center = (a: Surface) => ({ x: a.w / 2, y: (a.h - 60) / 2 })

export function App({ session, engine }: { session: Session; engine: Engine }) {
  const project = useSyncExternalStore(session.subscribe, () => session.project)
  const status = useSyncExternalStore(session.subscribe, () => session.state)
  const busy = useSyncExternalStore(engine.subscribe, () => engine.locked)
  const canvas = useRef<HTMLElement>(null)
  const addedTab = useRef<string | undefined>(undefined)
  const file = useRef<HTMLInputElement>(null)
  const backup = useRef<HTMLInputElement>(null)
  const importPort = useRef<Port | undefined>(undefined)
  const [area, setArea] = useState<Surface>({ w: innerWidth, h: innerHeight - 68, left: 0, top: 68 })
  const [view, setView] = useState<View>(() => fit(project.modules, area, project.strokes))
  const [auto, setAuto] = useState(true)
  const extraTracks = project.modules.reduce(
    (sum, m) => sum + (m.kind === 'recorder' ? m.tracks.length - DEFAULT_TRACKS : 0),
    0,
  )
  const mobile = area.w < 760 || (area.w < 950 && innerHeight >= area.w)
  const [free, setFree] = useState(false)
  const stack = mobile && !free
  const [moving, setMoving] = useState<BoardModule>()
  const [ghost, setGhost] = useState<{ kind: Kind; at: Point }>()
  const [front, setFront] = useState<string>()
  const [hand, setHand] = useState(false)
  const [panning, setPanning] = useState(false)
  const [wire, setWire] = useState<Port>()
  const [tip, setTip] = useState<Point>()
  const [dialog, setDialog] = useState<DialogState>()
  const [toastText, setToastText] = useState('')
  const [labels, toggleLabels] = useState(false)
  const [working, setWorking] = useState(false)
  const [chosenSynth, focusSynth] = useState<string>()
  const selectedSynth =
    project.modules.find((m) => m.kind === 'synth' && m.id === chosenSynth)?.id ||
    project.modules.find((m) => m.kind === 'synth')?.id
  const timeout = useRef(0)
  const toast = (message: string) => {
    setToastText(message)
    window.clearTimeout(timeout.current)
    timeout.current = window.setTimeout(() => setToastText(''), 3400)
  }
  const ink = useInk(session, toast)
  engine.notice = toast
  const close = () => setDialog(undefined)
  const resetView = () => {
    setView(fit(session.project.modules, area, session.project.strokes))
    setAuto(true)
  }
  const zoom = (factor: number) => {
    setView((v) => scaleAt(v, factor, center(area)))
    setAuto(false)
  }
  const cancel = () => {
    setWire(undefined)
    setTip(undefined)
  }
  const pan = (on: boolean) => {
    setHand(on)
    ink.clear()
    cancel()
  }
  const draw = () => {
    setHand(false)
    cancel()
    ink.setSettings((s) => ({ ...s, mode: s.mode ? null : 'draw' }))
  }
  useLayoutEffect(() => {
    const el = canvas.current!
    const resize = () => {
      const rect = el.getBoundingClientRect()
      setArea({ w: rect.width, h: rect.height, left: rect.left, top: rect.top })
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (auto) setView(fit(session.project.modules, area, session.project.strokes))
  }, [area, session, auto, extraTracks])
  useLayoutEffect(() => {
    if (!addedTab.current) return
    const field = canvas.current?.querySelector<HTMLInputElement>(
      '[data-module="' + addedTab.current + '"] .tab-fret-input',
    )
    field?.focus({ preventScroll: true })
    addedTab.current = undefined
  }, [project.modules])
  useEffect(() => {
    document.title = project.title + ' · Patchpad'
  }, [project.title])
  useEffect(() => {
    if (status === 'conflict' || status === 'deleted') setDialog({ type: 'save' })
  }, [status])
  useEffect(() => {
    if (wire && !portAt(project, wire)) cancel()
  }, [project, wire])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (busy || session.state === 'offline' || session.state === 'error') {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, session])
  useEffect(() => {
    const el = canvas.current!
    const wheel = (e: WheelEvent) => {
      if (stack || e.target instanceof HTMLTextAreaElement) return
      e.preventDefault()
      const at = local(area, cursor(e))
      const factor = Math.exp(
        -clamp(e.deltaY * (e.deltaMode === 1 ? 0.03 : e.ctrlKey ? 0.008 : 0.0015), -0.33, 0.33),
      )
      setView((v) => scaleAt(v, factor, at))
      setAuto(false)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [area, stack])
  const edit = (fn: Edit, group?: string) => {
    if (engine.locked) {
      toast('Finish recording or loading audio before changing connections.')
      return
    }
    session.edit(fn, group)
  }
  const change = (id: string, patch: Partial<BoardModule>, group?: string) => {
    session.edit(
      (p) => ({
        ...p,
        modules: p.modules.map((m) => (m.id === id ? ({ ...m, ...patch } as BoardModule) : m)),
      }),
      group,
    )
  }
  const track = (port: Port, patch: Partial<Track>, group?: string) => {
    session.edit(
      (p) => mapTracks(p, (t, i, r) => (port.module === r.id && port.track === i ? { ...t, ...patch } : t)),
      group,
    )
  }
  const chooseFile = (port: Port) => {
    importPort.current = port
    file.current?.click()
  }
  const rename = (id?: string) => setDialog({ type: 'rename', id })
  const remove = (id: string) => {
    engine.releaseKeys(id)
    edit((p) => removeModule(p, id))
    cancel()
    toast('Module removed · Undo to restore')
  }
  const beginDrag = (e: ReactPointer, m: BoardModule) => {
    if (e.button !== 0 || stack || hand) return
    e.preventDefault()
    cancel()
    const start = cursor(e)
    const destination = (at: Point) => ({
      x: clamp(Math.round(m.x + (at.x - start.x) / view.zoom), -999999, 999999),
      y: clamp(Math.round(m.y + (at.y - start.y) / view.zoom), -999999, 999999),
    })
    setFront(m.id)
    follow(
      e,
      (ev) => {
        if (dist(start, cursor(ev)) < 2) return
        setMoving({ ...m, ...destination(cursor(ev)) })
      },
      (ev, cancelled) => {
        setMoving(undefined)
        setFront(undefined)
        if (cancelled) return
        const moved = dist(start, cursor(ev)) >= 2
        if (moved) setAuto(false)
        const place = moved ? destination(cursor(ev)) : { x: m.x, y: m.y }
        session.edit((p) => {
          const index = p.modules.findIndex((o) => o.id === m.id)
          if (index < 0) return p
          const modules = moveWithNotes(p.modules, p.modules[index], place)
          const card = modules[index]
          const { w, h } = moduleSize(card)
          const covered = p.modules
            .slice(index + 1)
            .some(
              (o) =>
                card.x + w > o.x &&
                card.x < o.x + moduleSize(o).w &&
                card.y + h > o.y &&
                card.y < o.y + moduleSize(o).h,
            )
          if (!moved && !covered) return p
          if (covered) {
            modules.splice(index, 1)
            modules.push(card)
          }
          return { ...p, modules }
        })
      },
    )
  }
  const connect = (a: Port, b: Port) => {
    if (portKey(a) === portKey(b)) {
      cancel()
      return
    }
    const link = connectionFor(project, a, b)
    if (!link && (inlet(a) === undefined) === (inlet(b) === undefined)) {
      setWire(b)
      setTip(undefined)
      return
    }
    if (link) {
      edit((p) => {
        const current = connectionFor(p, a, b)
        return current ? setConnection(p, current, true) : p
      })
      if (link.input === 'clock' && link.target.kind === 'synth' && !link.target.arp)
        toast('Clock connected. Turn on Arp and hold a chord to hear it.')
      if (link.input === 'note') toast('Note attached. It will move with ' + link.target.name + '.')
    } else toast('Those sockets are for different kinds of cables.')
    cancel()
  }
  const portClick = (port: Port) => {
    if (engine.locked) return
    if (wire) connect(wire, port)
    else setWire(port)
  }
  const startWire = (e: ReactPointer, port: Port) => {
    if (e.button !== 0) return
    ink.clear()
    e.preventDefault()
    e.stopPropagation()
    if (engine.locked) {
      toast('Finish the take before repatching.')
      return
    }
    const start = cursor(e)
    if (!wire) setWire(port)
    follow(
      e,
      (ev) => {
        const at = cursor(ev)
        const other = hitPort(at)
        setTip(other ? portAt(project, other) : toWorld(view, local(area, at)))
      },
      (ev, aborted) => {
        const at = cursor(ev)
        const target = hitPort(at)
        if (aborted) cancel()
        else if (wire) connect(wire, target || port)
        else if (target && portKey(target) !== portKey(port)) connect(port, target)
        else if (dist(at, start) > 6) cancel()
        else {
          setTip(undefined)
          setWire(port)
        }
      },
    )
  }
  const addModule = (m: BoardModule, at?: Point) => {
    if (project.modules.length >= MAX_MODULES) {
      toast('This board has room for ' + MAX_MODULES + ' modules.')
      return
    }
    const size = moduleSize(m)
    const world = at ? toWorld(view, local(area, at)) : undefined
    const place = world
      ? { x: Math.round(world.x - size.w / 2), y: Math.round(world.y - size.h / 2) }
      : positionFor(project.modules, m, view, area)
    place.x = clamp(place.x, -999999, 999999)
    place.y = clamp(place.y, -999999, 999999)
    const name = uniqueModuleName(project.modules, m.name)
    const next = { ...m, name, ...place }
    if (m.kind === 'tab') addedTab.current = m.id
    edit((p) => ({ ...p, modules: [...p.modules, next] }))
    if (!session.project.modules.some((o) => o.id === m.id)) return
    if (m.kind === 'synth') focusSynth(m.id)
    pan(false)
    setFront(m.id)
    cancel()
    if (stack) {
      requestAnimationFrame(() => {
        const card = canvas.current?.querySelector<HTMLElement>('[data-module="' + m.id + '"]')
        card?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      })
    } else if (!at) {
      const x = place.x * view.zoom + view.x,
        y = place.y * view.zoom + view.y
      if (
        auto ||
        x < 12 ||
        x + size.w * view.zoom > area.w - 12 ||
        y < 12 ||
        y + size.h * view.zoom > area.h - 90
      )
        resetView()
    }
  }
  const duplicate = (m: BoardModule) => {
    const copy = { ...structuredClone(m), id: uid(), name: (m.name + ' copy').slice(0, 48) }
    if (copy.kind === 'recorder') for (const t of copy.tracks) t.armed = false
    addModule(copy)
  }
  const add = (kind: Kind, e?: ReactPointer) => {
    const m = createModule(kind, 0, 0)
    if (!e) {
      addModule(m)
      return
    }
    if (e.button !== 0) return
    e.preventDefault()
    const start = cursor(e)
    follow(
      e,
      (ev) => {
        const at = cursor(ev)
        if (!stack && dist(start, at) > 5) setGhost({ kind, at })
      },
      (ev, aborted) => {
        setGhost(undefined)
        if (aborted) return
        const at = cursor(ev)
        if (stack || dist(at, start) < 6) addModule(m)
        else if (at.y > area.top && at.y < innerHeight - 65) addModule(m, at)
      },
    )
  }

  const touchPoints = useRef(new Map<number, Point>())
  const pinch = useRef<{ view: View; center: Point; distance: number } | undefined>(undefined)
  const panBoard = (e: ReactPointer) => {
    if (stack || !(e.button === 0 || e.button === 1)) return
    const elem = e.target as HTMLElement
    if (elem.closest('dialog,.pop')) return
    if (ink.settings.mode && e.button === 0 && !elem.closest('.module,.pop')) {
      e.preventDefault()
      e.stopPropagation()
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      ink.begin(e, view, { x: area.left, y: area.top })
      return
    }
    const existing = touchPoints.current
    if (!hand && e.button !== 1 && elem.closest('.module,.cable,button,.pop') && !existing.size) return
    e.preventDefault()
    e.stopPropagation()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    cancel()
    setFront(undefined)
    const at = local(area, cursor(e))
    existing.set(e.pointerId, at)
    const measure = () => {
      const [a, b] = existing.values()
      return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.max(1, dist(a, b)) }
    }
    if (existing.size === 2) pinch.current = { view, ...measure() }
    setPanning(true)
    follow(
      e,
      (ev) => {
        const point = local(area, cursor(ev))
        existing.set(e.pointerId, point)
        if (existing.size === 2 && pinch.current) {
          const now = measure(),
            start = pinch.current
          const next = scaleAt(start.view, now.distance / start.distance, start.center)
          setView({
            ...next,
            x: next.x + now.center.x - start.center.x,
            y: next.y + now.center.y - start.center.y,
          })
        } else if (existing.size === 1 && !pinch.current) {
          setView({ ...view, x: view.x + point.x - at.x, y: view.y + point.y - at.y })
        }
        setAuto(false)
      },
      () => {
        existing.delete(e.pointerId)
        if (!existing.size) {
          pinch.current = undefined
          setPanning(false)
        }
      },
    )
  }

  const navigate = async (action: string) => {
    if (action === 'save') {
      setDialog({ type: 'save' })
      return
    }
    if (busy || working) return
    if (action === 'projects') {
      setDialog({ type: 'projects' })
      return
    }
    if (action === 'import') {
      backup.current?.click()
      return
    }
    setWorking(true)
    try {
      if (action === 'export') {
        await exportBoard(session)
        toast('Project downloaded')
        return
      }
      if (action === 'delete') {
        if (!(await session.flush())) setDialog({ type: 'save' })
        else
          setDialog({
            type: 'delete',
            project: { id: session.id, title: session.project.title, revision: session.revision },
          })
        return
      }
      await engine.stop()
      if (action !== 'duplicate' && !(await session.flush())) {
        setDialog({ type: 'save' })
        return
      }
      const id =
        action === 'duplicate'
          ? (await session.copy()).id
          : action === 'new' || action === 'starter'
            ? (await createProject(action === 'new')).id
            : action
      location.assign(projectUrl(id))
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setWorking(false)
    }
  }
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      if (!(await session.flush())) {
        toast('Link copied. The latest edits are still unsaved.')
      }
      return true
    } catch {
      setDialog({ type: 'link' })
      return false
    }
  }
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (
        dialog ||
        document.querySelector('.pop,dialog[open]') ||
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLInputElement && el.type !== 'range' && !el.matches('.tab-fret-input')) ||
        el.isContentEditable
      )
        return
      if (e.metaKey || e.ctrlKey) {
        if (e.code === 'KeyZ' || e.code === 'KeyY') {
          e.preventDefault()
          if (engine.locked) return
          if (e.shiftKey || e.code === 'KeyY') session.redo()
          else session.undo()
        } else if (e.code === 'KeyS') {
          e.preventDefault()
          void session.flush()
        }
        return
      }
      if (e.altKey || e.repeat) return
      if (el.closest('.tab-grid') && !['Space', 'Escape', 'KeyR'].includes(e.code)) return
      if (e.key === 'Escape') {
        if (wire) cancel()
        else if (hand || ink.settings.mode) pan(false)
        else void engine.stop()
      } else if (e.code === 'Space') {
        if (el.closest('.module-play, .clock-controls button, .all-projects, .add-track')) return
        e.preventDefault()
        engine.toggle()
      } else if (e.code === 'KeyR') engine.record()
      else if (e.code === 'Digit0') resetView()
      else if (e.code === 'Equal') zoom(1.16)
      else if (e.code === 'Minus') zoom(1 / 1.16)
      else if (e.code === 'KeyH' && e.shiftKey) pan(true)
      else if (e.code === 'KeyD' && e.shiftKey && !stack) draw()
      else if (e.code === 'KeyV') pan(false)
      else if (e.key === '?') setDialog({ type: 'help' })
      else if (selectedSynth && keyCodes.includes(e.code)) {
        const synth = findSource(session.project, selectedSynth)
        if (synth?.kind === 'synth') {
          e.preventDefault()
          engine.keyDown(synth.id, e.code, (synth.octave + 1) * 12 + keyCodes.indexOf(e.code))
        }
      }
    }
    const keyup = (e: KeyboardEvent) => engine.keyUp(e.code)
    window.addEventListener('keydown', keydown)
    window.addEventListener('keyup', keyup)
    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('keyup', keyup)
    }
  })

  const original = moving && project.modules.find((m) => m.id === moving.id)
  const current: Project =
    moving && original ? { ...project, modules: moveWithNotes(project.modules, original, moving) } : project
  const showHint = !!wire
  const style = {
    '--gap': Math.max(8, (stack ? 1 : view.zoom) * 22) + 'px',
    '--origin-x': (stack ? 0 : view.x) + 'px',
    '--origin-y': (stack ? 0 : view.y) + 'px',
  } as CSSProperties
  return (
    <StudioProvider
      value={{
        project: current,
        session,
        engine,
        edit,
        change,
        track,
        rename,
        remove,
        duplicate,
        toast,
        focusSynth,
        selectedSynth,
        startWire,
        wire,
        portClick,
        moving: moving?.id,
        beginDrag,
        chooseFile,
        audioDevices: (port) => setDialog({ type: 'audio', port }),
        labels,
        toggleLabels: () => toggleLabels((v) => !v),
      }}
    >
      <Header navigate={navigate} copyLink={copyLink} />
      <main
        ref={canvas}
        aria-label="Music board"
        className={
          'canvas' +
          (hand ? ' pan' : '') +
          (panning ? ' panning' : '') +
          (wire ? ' patching' : '') +
          (stack ? ' stacked' : '') +
          (ink.settings.mode ? ' ' + ink.settings.mode : '')
        }
        style={style}
        onPointerDownCapture={panBoard}
        onPointerMove={(e) => {
          if (wire && !stack && !e.buttons) setTip(toWorld(view, local(area, cursor(e))))
        }}
      >
        {stack ? (
          <div className="stack">
            <StackCables width={area.w} />
            {current.modules.map((m) => {
              const { w, h } = moduleSize(m)
              const scale = Math.min(1, (area.w - 40) / w)
              return (
                <div className="stack-space" key={m.id} style={{ width: w * scale, height: h * scale }}>
                  <div style={{ transform: 'scale(' + scale + ')', transformOrigin: 'top left' }}>
                    {renderModule(m)}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div
            className="world"
            style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.zoom + ')' }}
          >
            <Sketch strokes={project.strokes} draft={ink.draft} />
            <Cables end={tip} />
            {current.modules.map((m) => (
              <div key={m.id} className={'module-layer' + (front === m.id ? ' front' : '')}>
                {renderModule(m)}
              </div>
            ))}
          </div>
        )}
        {!project.modules.length && !project.strokes.length && !ink.draft && (
          <div className="empty-board">
            <div className="empty-icon">
              <Plus size={32} />
            </div>
            <h2>Start a new patch</h2>
            <p>Add an instrument or a note from the dock.</p>
          </div>
        )}
      </main>
      <Dock
        hand={hand}
        pan={pan}
        ink={ink}
        draw={draw}
        add={add}
        zoom={zoom}
        fit={resetView}
        scale={view.zoom}
        help={() => setDialog({ type: 'help' })}
        stack={stack}
        mobile={mobile}
        switchLayout={() => {
          setFree(!free)
          resetView()
          pan(false)
        }}
        cancel={cancel}
      />
      {ghost && (
        <div className="ghost" style={{ ...tint(ghost.kind), left: ghost.at.x, top: ghost.at.y }}>
          <Glyph kind={ghost.kind} />
          {NAMES[ghost.kind]}
        </div>
      )}
      {toastText && !showHint && (
        <div className="toast" role="status">
          {toastText}
        </div>
      )}
      {dialog?.type === 'rename' && <RenameDialog id={dialog.id} close={close} />}
      {dialog?.type === 'help' && <Help close={close} />}
      {dialog?.type === 'delete' && (
        <DeleteProjectDialog current={session} project={dialog.project} close={close} />
      )}
      {dialog?.type === 'projects' && (
        <ProjectLibrary
          current={session}
          close={close}
          open={(id) => {
            close()
            if (id !== session.id) void navigate(id)
          }}
        />
      )}
      {dialog?.type === 'audio' && <AudioDevicesDialog port={dialog.port} close={close} />}
      {dialog?.type === 'link' && (
        <Modal title="Project link" close={close}>
          <p>Anyone who can reach this server and has this link can edit or delete the project.</p>
          <input
            className="rename"
            readOnly
            autoFocus
            value={location.href}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="actions">
            <button className="primary" onClick={close}>
              <Check size={15} />
              Done
            </button>
          </div>
        </Modal>
      )}
      {dialog?.type === 'save' && (
        <Modal
          title={
            status === 'deleted'
              ? 'This project was deleted'
              : status === 'conflict'
                ? 'This project changed elsewhere'
                : 'Save project'
          }
          close={close}
        >
          {status === 'deleted' ? (
            <>
              <p>
                This link no longer works. You can save the work in this tab as a new project. Deleted audio
                recordings can’t be copied.
              </p>
              <div className="actions">
                <a className="secondary" href="projects">
                  All projects
                </a>
                <button className="primary" disabled={busy || working} onClick={() => navigate('duplicate')}>
                  Save a copy
                </button>
              </div>
            </>
          ) : status === 'conflict' ? (
            <>
              <p>
                Keep your edits in a separate project or reload the version saved by the other tab. Reloading
                discards your local changes.
              </p>
              <div className="actions">
                <button className="secondary" onClick={() => session.discardConflict()}>
                  Reload saved
                </button>
                <button className="primary" onClick={() => navigate('duplicate')}>
                  Save a copy
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                {status === 'saved'
                  ? 'All changes saved.'
                  : session.error || 'Could not reach the server. Check your connection and retry.'}
              </p>
              <div className="actions">
                <button className="secondary" onClick={close}>
                  Close
                </button>
                <button
                  className="primary"
                  onClick={async () => {
                    if (await session.flush()) close()
                  }}
                >
                  Retry save
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
      {working && (
        <div className="working">
          <LoaderCircle size={26} className="spin" />
        </div>
      )}
      <input
        type="file"
        hidden
        ref={backup}
        accept=".patchpad"
        aria-label="Import project file"
        onChange={async (e) => {
          const selected = e.target.files?.[0]
          e.currentTarget.value = ''
          if (!selected || busy || working) return
          setWorking(true)
          try {
            await engine.stop()
            if (!(await session.flush())) {
              setDialog({ type: 'save' })
              return
            }
            const id = await importBoard(selected)
            location.assign(projectUrl(id))
          } catch (error) {
            toast((error as Error).message)
          } finally {
            setWorking(false)
          }
        }}
      />
      <input
        type="file"
        hidden
        ref={file}
        accept="audio/*"
        aria-label="Import audio"
        onChange={(e) => {
          const selected = e.currentTarget.files?.[0]
          if (selected && importPort.current) void engine.importAudio(selected, importPort.current)
          e.currentTarget.value = ''
        }}
      />
    </StudioProvider>
  )
}
