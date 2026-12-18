import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Magnet, Piano, Play, Redo2, Square, Trash2, Undo2, X } from 'lucide-react'
import { clamp, mapTracks, MAX_EVENTS, type MidiNote, type Patch, type Port } from '../../shared/model.ts'
import { IconButton, Slider, useEngine, useMode, useStudio } from './controls'

const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const name = (key: number) => pitches[key % 12] + (Math.floor(key / 12) - 1)
const row = 18
const ruler = 25
const keys = Array.from({ length: 128 }, (_, i) => 127 - i)
const toGrid = (beat: number, grid: number) => Math.round(beat / grid) * grid
type Settings = { port: Port; title?: string; initial: MidiNote[]; patch: Patch; close: () => void }

function RollPlayhead({ width }: { width: number }) {
  const engine = useEngine()
  return <div className="edit-playhead" style={{ left: engine.beat * width }} />
}

export function PianoRoll({ port, title, initial, patch, close }: Settings) {
  const { project, track } = useStudio()
  const engine = useMode()
  const ref = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const velocityDrag = useRef(false)
  const [notes, setNotes] = useState(initial)
  const [selected, select] = useState(-1)
  const [grid, setGrid] = useState(0.25)
  const [back, setBack] = useState<MidiNote[][]>([])
  const [forward, setForward] = useState<MidiNote[][]>([])
  const [extent, setExtent] = useState(0)
  const beats = project.bars * 4
  const width = Math.max(60, (extent - 48) / beats)
  const note = notes[selected]
  const duration = Math.min(beats, 0.5)
  const replace = (list: MidiNote[], index: number, next: MidiNote) =>
    list.map((n, i) => (i === index ? next : n))
  const checkpoint = () => {
    setBack((stack) => [...stack.slice(-39), notes])
    setForward([])
  }
  const commit = (next: MidiNote[]) => {
    checkpoint()
    setNotes(next)
  }
  const remove = (i: number) => {
    commit(notes.filter((_, k) => i !== k))
    select(-1)
  }
  const undo = () => {
    if (!back.length) return
    setForward([...forward, notes])
    setNotes(back.at(-1)!)
    setBack(back.slice(0, -1))
    select(-1)
  }
  const redo = () => {
    if (!forward.length) return
    setBack([...back, notes])
    setNotes(forward.at(-1)!)
    setForward(forward.slice(0, -1))
    select(-1)
  }
  const quantize = () =>
    commit(
      notes.map((n) => {
        if (n.at >= beats) return n
        const at = clamp(toGrid(n.at, grid), 0, beats - grid)
        return { ...n, at, length: clamp(toGrid(n.length, grid), grid, beats - at) }
      }),
    )
  const add = (key: number, position: number) => {
    if (notes.length >= MAX_EVENTS) return
    const at = clamp(Math.floor(position / grid) * grid, 0, beats - grid)
    const event = { key, at, length: Math.min(beats - at, duration), velocity: 0.8 }
    commit([...notes, event])
    select(notes.length)
    engine.previewPitch(patch, key, event.velocity)
  }
  const save = () => {
    const ordered = notes.slice().sort((a, b) => a.at - b.at || a.key - b.key)
    track(port, { clip: ordered.length ? { kind: 'synth', notes: ordered, patch } : null })
    close()
  }
  const toggle = () => {
    if (engine.active) void engine.stop()
    else void engine.start(false)
  }

  useLayoutEffect(() => {
    const el = ref.current!,
      container = scroll.current!
    el.showModal()
    const middle = initial.length
      ? (Math.min(...initial.map((n) => n.key)) + Math.max(...initial.map((n) => n.key))) / 2
      : 60
    container.scrollTop = clamp((127 - middle) * row - container.clientHeight / 2 + ruler, 0, row * 128)
    const resize = () => setExtent(container.clientWidth)
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()
    return () => {
      observer.disconnect()
      void engine.stop()
      engine.previewProject(undefined)
      el.close()
    }
  }, [engine])
  useEffect(() => {
    const draft = mapTracks(project, (t, i, r) =>
      i === port.track && r.id === port.module ? { ...t, clip: { kind: 'synth', notes, patch } } : t,
    )
    engine.previewProject(draft)
  }, [notes, project, patch, port.module, port.track, engine])

  function move(e: PointerEvent<HTMLButtonElement>, index: number) {
    if (e.button !== 0) return
    select(index)
    const start = notes[index]
    const resize = (e.target as HTMLElement).classList.contains('note-resize')
    const left = e.clientX,
      top = e.clientY
    const scroller = scroll.current!,
      sx = scroller.scrollLeft,
      sy = scroller.scrollTop
    let moved = false
    let pitch = start.key
    if (!engine.active) engine.previewPitch(patch, start.key, start.velocity)
    const button = e.currentTarget
    button.setPointerCapture(e.pointerId)
    const drag = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - left + scroller.scrollLeft - sx,
        dy = ev.clientY - top + scroller.scrollTop - sy
      if (!moved) {
        if (Math.hypot(dx, dy) < 3) return
        checkpoint()
        moved = true
      }
      const candidate = { ...start }
      if (resize)
        candidate.length = clamp(
          toGrid(start.length + dx / width, grid),
          Math.min(grid, beats - start.at),
          beats - start.at,
        )
      else {
        candidate.at = clamp(toGrid(start.at + dx / width, grid), 0, Math.max(0, beats - start.length))
        candidate.key = clamp(start.key - Math.round(dy / row), 0, 127)
        if (candidate.key !== pitch && !engine.active)
          engine.previewPitch(patch, candidate.key, candidate.velocity)
        pitch = candidate.key
      }
      setNotes(replace(notes, index, candidate))
    }
    const done = () => {
      button.removeEventListener('pointermove', drag)
      button.removeEventListener('lostpointercapture', done)
    }
    button.addEventListener('pointermove', drag)
    button.addEventListener('lostpointercapture', done)
  }

  return createPortal(
    <dialog
      ref={ref}
      className="piano-editor"
      aria-label="Piano roll"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
        if (e.code === 'Space') {
          e.preventDefault()
          toggle()
        } else if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          if (e.shiftKey) redo()
          else undo()
        } else if (note && (e.key === 'Backspace' || e.key === 'Delete')) {
          e.preventDefault()
          remove(selected)
        } else if (note && e.key.startsWith('Arrow')) {
          e.preventDefault()
          const key = clamp(note.key + (e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0), 0, 127)
          const at = clamp(
            note.at + (e.key === 'ArrowRight' ? grid : e.key === 'ArrowLeft' ? -grid : 0),
            0,
            Math.max(0, beats - note.length),
          )
          commit(replace(notes, selected, { ...note, key, at }))
          if (key !== note.key) engine.previewPitch(patch, key, note.velocity)
        }
      }}
    >
      <div className="modal-title">
        <h2>
          <Piano size={20} />
          Piano roll <span title={title}>{title ?? 'Track ' + (port.track! + 1)}</span>
        </h2>
        <IconButton label="Close piano roll" onClick={close}>
          <X size={19} />
        </IconButton>
      </div>
      <div className="edit-tools">
        <button className="primary audition" onClick={toggle} disabled={engine.busy}>
          {engine.active ? (
            <>
              <Square size={13} fill="currentColor" />
              Stop
            </>
          ) : (
            <>
              <Play size={13} fill="currentColor" />
              Play mix
            </>
          )}
        </button>
        <IconButton label="Undo note edit" disabled={!back.length} onClick={undo}>
          <Undo2 size={16} />
        </IconButton>
        <IconButton label="Redo note edit" disabled={!forward.length} onClick={redo}>
          <Redo2 size={16} />
        </IconButton>
        <label>
          <span>Grid</span>
          <select aria-label="Grid resolution" value={grid} onChange={(e) => setGrid(+e.target.value)}>
            <option value={0.5}>1/8</option>
            <option value={0.25}>1/16</option>
            <option value={0.125}>1/32</option>
          </select>
        </label>
        <button
          className="secondary quantize"
          disabled={!notes.length}
          title="Snap note starts and lengths to the grid"
          onClick={quantize}
        >
          <Magnet size={14} />
          Quantize
        </button>
      </div>
      <div className="editor-scroll" ref={scroll}>
        <div
          className="edit-matrix"
          style={
            {
              width: 48 + beats * width,
              '--unit': width * grid + 'px',
              '--beat': width + 'px',
              '--bar': width * 4 + 'px',
            } as CSSProperties
          }
        >
          <div className="edit-ruler">
            <div />
            {Array.from({ length: project.bars }, (_, i) => (
              <button key={i} onClick={() => engine.seek(i * 4)} aria-label={'Go to bar ' + (i + 1)}>
                {i + 1}
              </button>
            ))}
          </div>
          {keys.map((key) => (
            <div key={key} className={'edit-row' + (pitches[key % 12].includes('♯') ? ' sharp' : '')}>
              <button
                className="audition-key"
                onClick={() => engine.previewPitch(patch, key, 0.75)}
                aria-label={'Preview ' + name(key)}
              >
                {name(key)}
              </button>
              <div
                className="cells"
                data-key={key}
                onClick={(e) => add(key, (e.clientX - e.currentTarget.getBoundingClientRect().left) / width)}
              />
            </div>
          ))}
          <div className="edit-events">
            {notes.map(
              (n, i) =>
                n.at < beats && (
                  <button
                    key={i}
                    className={'event' + (i === selected ? ' chosen' : '')}
                    aria-pressed={i === selected}
                    aria-label={name(n.key) + ' note ' + (i + 1)}
                    title={name(n.key) + ' · ' + n.length.toFixed(2) + ' beats'}
                    style={{
                      left: n.at * width,
                      width: Math.max(6, n.length * width - 1),
                      top: (127 - n.key) * row + 1,
                      opacity: 0.6 + n.velocity * 0.4,
                    }}
                    onPointerDown={(e) => move(e, i)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      remove(i)
                    }}
                    onClick={() => select(i)}
                  >
                    <i className="note-resize" />
                  </button>
                ),
            )}
            <RollPlayhead width={width} />
          </div>
        </div>
      </div>
      <div className="edit-footer">
        {note ? (
          <div className="velocity">
            <strong>{name(note.key)}</strong>Velocity
            <div
              onPointerDown={(e) => {
                velocityDrag.current = true
                checkpoint()
                const release = () => {
                  velocityDrag.current = false
                  window.removeEventListener('pointerup', release)
                  window.removeEventListener('pointercancel', release)
                }
                window.addEventListener('pointerup', release)
                window.addEventListener('pointercancel', release)
                e.stopPropagation()
              }}
            >
              <Slider
                label="Note velocity"
                min={0.01}
                value={note.velocity}
                onChange={(velocity) => {
                  const next = replace(notes, selected, { ...note, velocity })
                  if (velocityDrag.current) setNotes(next)
                  else commit(next)
                }}
              />
            </div>
            <IconButton label="Delete note" onClick={() => remove(selected)}>
              <Trash2 size={16} />
            </IconButton>
          </div>
        ) : (
          <span>Click to add a note. Drag to move it or pull its right edge to resize.</span>
        )}
        <div className="actions">
          <button className="secondary" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={engine.busy} onClick={save}>
            Apply
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
