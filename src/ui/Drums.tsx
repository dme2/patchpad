import { useRef } from 'react'
import { Dice5, Eraser, RotateCcw } from 'lucide-react'
import { clockRate, defaultPattern, KITS, LANES, type Drums } from '../../shared/model.ts'
import { Choice, IconButton, Item, Slider, useEngine, useMode, useStudio } from './controls'
import { ModuleShell } from './Module'

function StepNumbers({ m }: { m: Drums }) {
  const engine = useEngine()
  const { project } = useStudio()
  const step = engine.beat * 4 * clockRate(project, m)
  const whole = Math.floor(step)
  const current = engine.active ? (whole - (whole % 2 && step - whole < m.swing ? 1 : 0)) % 16 : -1
  return (
    <div className="step-row numbers">
      <span />
      {Array.from({ length: 16 }, (_, i) => (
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
  const { change, session } = useStudio()
  const engine = useMode()
  const drag = useRef<{ pointer: number; enabled: boolean; visited: Set<string> } | null>(null)
  const locked = engine.recording
  const changeStep = (row: number, col: number, value: boolean) => {
    const current = session.project.modules.find((v) => v.id === m.id) as Drums
    if (current.pattern[row][col] === value) return
    const pattern = current.pattern.map((r) => r.slice())
    pattern[row][col] = value
    change(m.id, { pattern }, m.id + 'paint')
    if (value && !engine.active) engine.preview(m, row)
  }
  const randomize = () => {
    const pattern = m.pattern.map((row, lane) =>
      row.map((_, i) => {
        if (lane === 0) return i === 0 || Math.random() < (i % 2 ? 0.13 : 0.37)
        if (lane === 1) return i === 4 || i === 12 || Math.random() < 0.07
        if (lane === 2) return Math.random() < (i % 2 ? 0.26 : 0.84)
        return Math.random() < (i % 4 ? 0.09 : 0.4)
      }),
    )
    change(m.id, { pattern })
  }
  return (
    <ModuleShell
      module={m}
      menu={(close) => (
        <>
          <Item
            icon={<Eraser />}
            disabled={locked}
            onClick={() => {
              change(m.id, { pattern: m.pattern.map((row) => row.map(() => false)) })
              close()
            }}
          >
            Clear pattern
          </Item>
          <Item
            icon={<RotateCcw />}
            disabled={locked}
            onClick={() => {
              change(m.id, { pattern: defaultPattern() })
              close()
            }}
          >
            Reset pattern
          </Item>
          <div className="rule" />
        </>
      )}
    >
      <div className="drum-body">
        <div className="drum-options">
          <Choice
            value={m.kit}
            label="Drum kit"
            className="kit"
            options={KITS}
            show={(v) => v + ' kit'}
            disabled={locked}
            onChange={(kit) => change(m.id, { kit })}
          />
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
          <IconButton label="Randomize pattern" className="dice" disabled={locked} onClick={randomize}>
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
            changeStep(i, j, d.enabled)
          }}
          onLostPointerCapture={() => {
            drag.current = null
            session.endGroup()
          }}
        >
          <StepNumbers m={m} />
          {m.pattern.map((row, i) => (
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
