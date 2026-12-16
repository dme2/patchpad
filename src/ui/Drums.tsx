import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Dice5,
  Eraser,
  Minus,
  Play,
  Plus,
  RotateCcw,
} from 'lucide-react'
import {
  clockRate,
  defaultPattern,
  drumBars,
  DRUM_GROUP,
  DRUM_STEPS,
  KITS,
  LANES,
  MAX_BARS,
  resizeDrumLoop,
  type Drums,
} from '../../shared/model.ts'
import { Choice, IconButton, Item, Slider, useMode, useStudio } from './controls'
import { ModuleShell } from './Module'

function StepNumbers({
  m,
  bar,
  playing,
  follow,
}: {
  m: Drums
  bar: number
  playing: number
  follow?: () => void
}) {
  const { project, engine } = useStudio()
  const bars = drumBars(m)
  const rate = clockRate(project, m)
  const current = useSyncExternalStore(engine.subscribe, () => {
    if (playing !== bar) return -1
    const step = engine.beatFor(m.id) * 4 * rate
    const whole = Math.floor(step)
    return (whole - (whole % 2 && step - whole < m.swing ? 1 : 0)) % DRUM_STEPS
  })
  return (
    <div className="step-row numbers">
      {follow && playing >= 0 ? (
        <button
          className="drum-position follow"
          aria-label="Follow drum playback"
          title="Follow drum playback"
          onClick={follow}
        >
          <Play size={11} fill="currentColor" /> {playing + 1}/{bars}
        </button>
      ) : (
        <span className="drum-position">{bars > 1 && `Bar ${bar + 1}/${bars}`}</span>
      )}
      {Array.from({ length: DRUM_STEPS }, (_, i) => (
        <span key={i} className={'step-number' + (current === i ? ' now' : '')}>
          {i + 1}
        </span>
      ))}
    </div>
  )
}

function instrument(lane: number) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 20 20"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      fill="none"
    >
      {lane === 0 ? (
        <>
          <circle cx="10" cy="10" r="7.5" />
          <circle cx="10" cy="10" r="4.5" />
          <path d="M4 15l-1.5 2.5M16 15l1.5 2.5" />
        </>
      ) : lane === 1 ? (
        <>
          <ellipse cx="10" cy="6" rx="7.6" ry="3" />
          <path d="M2.4 6v7c0 4 15.2 4 15.2 0V6M6.7 9v6M13.3 9v6" />
        </>
      ) : lane === 2 ? (
        <>
          <path d="M10 2v16M2 8h16L10 5 2 8ZM3 11h14M7 18h6" />
        </>
      ) : (
        <>
          <path d="M9 4v8M5.5 5.8v6.5M12.5 5v7M16 7.5v4.8a6.3 6.3 0 0 1-11 4l-3-5" />
          <path d="M3 3 1.5 2m15.5 0 1.5-1" />
        </>
      )}
    </svg>
  )
}

export function DrumsCard({ m }: { m: Drums }) {
  const { change, edit, project, session, toast } = useStudio()
  const engine = useMode()
  const drag = useRef<{ pointer: number; enabled: boolean; visited: Set<string>; bar: number } | null>(null)
  const locked = engine.locked
  const bars = drumBars(m)
  const rate = clockRate(project, m)
  const [selected, setSelected] = useState(0)
  const [pinned, setPinned] = useState(false)
  const playing = useSyncExternalStore(engine.subscribe, () =>
    engine.moduleState(m.id) === 'playing' ? Math.floor((engine.beatFor(m.id) * rate) / 4) % bars : -1,
  )
  const active = playing >= 0
  const bar = playing >= 0 && !pinned ? playing : Math.min(selected, bars - 1)
  const first = bar - (bar % DRUM_GROUP)
  const offset = bar * DRUM_STEPS
  const visible = m.pattern.map((row) => row.slice(offset, offset + DRUM_STEPS))
  useEffect(() => {
    if (!active) setPinned(false)
  }, [active])
  function select(index: number) {
    setSelected(index)
    if (active) setPinned(true)
  }
  function extend() {
    if (locked || bars === MAX_BARS) return
    edit((p) => resizeDrumLoop(p, m.id, 1))
    select(bars === 1 ? 0 : bars)
    if (bars + DRUM_GROUP > MAX_BARS * rate) {
      toast('Half speed fits 16 drum bars. Set the Clock to 1× to hear the full pattern.')
    } else if (
      project.modules.some(
        (r) =>
          r.kind === 'recorder' &&
          r.tracks.some((t) => t.source === m.id && t.clip?.kind === 'drums' && !t.liveDrums),
      )
    )
      toast('Playing the live pattern. Choose Play recorded drums in the track menu to switch back.')
  }
  const changeStep = (row: number, col: number, value: boolean, target = bar) => {
    const current = session.project.modules.find((v) => v.id === m.id) as Drums
    const index = target * DRUM_STEPS + col
    if (locked || index >= current.pattern[row].length || current.pattern[row][index] === value) return
    select(target)
    const pattern = current.pattern.slice()
    pattern[row] = pattern[row].slice()
    pattern[row][index] = value
    change(m.id, { pattern }, m.id + 'paint')
    if (value && !active && !engine.counting) engine.preview(m, row)
  }
  const replaceBar = (rows: boolean[][]) => {
    select(bar)
    const pattern = m.pattern.map((row, i) =>
      row.slice(0, offset).concat(rows[i], row.slice(offset + DRUM_STEPS)),
    )
    change(m.id, { pattern })
  }
  const randomize = () => {
    const pattern = visible.map((row, lane) =>
      row.map((_, i) => {
        if (lane === 0) return i === 0 || Math.random() < (i % 2 ? 0.13 : 0.37)
        if (lane === 1) return i === 4 || i === 12 || Math.random() < 0.07
        if (lane === 2) return Math.random() < (i % 2 ? 0.26 : 0.84)
        return Math.random() < (i % 4 ? 0.09 : 0.4)
      }),
    )
    replaceBar(pattern)
  }
  return (
    <ModuleShell
      module={m}
      controls={
        <button
          type="button"
          className="drum-extend"
          disabled={locked || bars === MAX_BARS}
          aria-label={bars === 1 ? 'Make 4 bars' : 'Add 4 bars'}
          title={
            bars === MAX_BARS
              ? 'Maximum of 32 bars'
              : bars === 1
                ? 'Make four editable copies of this bar'
                : `Copy bars ${bars - 3}–${bars} to the end`
          }
          onClick={extend}
        >
          {bars === 1 ? (
            <>
              <CopyPlus size={14} /> Make 4 bars
            </>
          ) : (
            <>
              <Plus size={14} /> 4 bars
            </>
          )}
        </button>
      }
      menu={(close) => (
        <>
          {bars > 1 && (
            <>
              <Item
                icon={<Eraser />}
                disabled={locked}
                onClick={() => {
                  replaceBar(visible.map((row) => row.map(() => false)))
                  close()
                }}
              >
                Clear bar {bar + 1}
              </Item>
              <Item
                icon={<Minus />}
                disabled={locked}
                onClick={() => {
                  edit((p) => resizeDrumLoop(p, m.id, -1))
                  select(Math.max(0, Math.min(bar, bars - DRUM_GROUP - 1)))
                  close()
                }}
              >
                {bars === DRUM_GROUP ? 'Keep only bar 1' : 'Remove last 4 bars'}
              </Item>
              <div className="rule" />
            </>
          )}
          <Item
            icon={<Eraser />}
            disabled={locked}
            onClick={() => {
              change(m.id, { pattern: m.pattern.map((row) => row.map(() => false)) })
              close()
            }}
          >
            {bars > 1 ? 'Clear all bars' : 'Clear pattern'}
          </Item>
          <Item
            icon={<RotateCcw />}
            disabled={locked}
            onClick={() => {
              const defaults = defaultPattern()
              change(m.id, {
                pattern: m.pattern.map((row, i) => row.map((_, j) => defaults[i][j % DRUM_STEPS])),
              })
              close()
            }}
          >
            {bars > 1 ? 'Reset all bars' : 'Reset pattern'}
          </Item>
          <div className="rule" />
        </>
      )}
    >
      <div className="drum-body">
        <div className={'drum-options' + (bars > 1 ? ' multi' : '')}>
          <Choice
            value={m.kit}
            label="Drum kit"
            className="kit"
            options={KITS}
            show={(v) => v + ' kit'}
            disabled={locked}
            onChange={(kit) => change(m.id, { kit })}
          />
          {bars > 1 && (
            <div className="drum-bars" role="group" aria-label="Drum bars">
              <IconButton
                label="Previous 4 drum bars"
                disabled={first === 0}
                onClick={() => select(first - DRUM_GROUP)}
              >
                <ChevronLeft size={15} />
              </IconButton>
              {Array.from({ length: DRUM_GROUP }, (_, i) => (
                <button
                  type="button"
                  key={i}
                  aria-label={'Drum bar ' + (first + i + 1)}
                  aria-pressed={bar === first + i}
                  aria-current={playing === first + i ? 'step' : undefined}
                  onClick={() => select(first + i)}
                >
                  {first + i + 1}
                </button>
              ))}
              <IconButton
                label="Next 4 drum bars"
                disabled={first + DRUM_GROUP >= bars}
                onClick={() => select(first + DRUM_GROUP)}
              >
                <ChevronRight size={15} />
              </IconButton>
            </div>
          )}
          <div className="swing">
            <label>Swing</label>
            <Slider
              label="Swing"
              disabled={locked}
              value={m.swing}
              max={0.65}
              onChange={(swing) => change(m.id, { swing }, m.id + 'swing')}
            />
            <span>{Math.round(m.swing * 100)}%</span>
          </div>
          <IconButton
            label={bars === 1 ? 'Randomize pattern' : 'Randomize bar ' + (bar + 1)}
            className="dice"
            disabled={locked}
            onClick={randomize}
          >
            <Dice5 size={17} />
          </IconButton>
        </div>
        <div
          className="steps"
          onPointerMove={(e) => {
            const d = drag.current
            if (!d || d.pointer !== e.pointerId) return
            const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-step]')
            if (!hit || !e.currentTarget.contains(hit)) return
            const step = hit.dataset.step!
            if (d.visited.has(step)) return
            d.visited.add(step)
            const [i, j] = step.split(',').map(Number)
            changeStep(i, j, d.enabled, d.bar)
          }}
          onLostPointerCapture={() => {
            drag.current = null
            session.endGroup()
          }}
        >
          <StepNumbers
            m={m}
            bar={bar}
            playing={playing}
            follow={pinned && bars > 1 ? () => setPinned(false) : undefined}
          />
          {visible.map((row, i) => (
            <div className="step-row" key={i}>
              <button className="lane" title={'Preview ' + LANES[i]} onClick={() => engine.preview(m, i)}>
                {instrument(i)}
                {LANES[i]}
              </button>
              {row.map((enabled, j) => (
                <button
                  key={j}
                  disabled={locked}
                  className={'pad' + (enabled ? ' on' : '')}
                  data-step={i + ',' + j}
                  aria-label={LANES[i] + ' step ' + (j + 1)}
                  aria-pressed={enabled}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    drag.current = {
                      pointer: e.pointerId,
                      bar,
                      enabled: !enabled,
                      visited: new Set([i + ',' + j]),
                    }
                    changeStep(i, j, !enabled)
                  }}
                  onClick={(e) => {
                    if (e.detail === 0) {
                      changeStep(i, j, !enabled)
                      session.endGroup()
                    }
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </ModuleShell>
  )
}
