import { useRef, useState, useSyncExternalStore } from 'react'
import { AudioLines, ChevronDown, Keyboard, KeyboardMusic, Unplug } from 'lucide-react'
import { clamp, WAVES, type Patch, type Synth } from '../../shared/model.ts'
import { Item, Pop, Stepper, useStudio } from './controls'
import { useMidiInput } from './MidiInput'
import { ModuleShell } from './Module'

export const keyCodes = [
  'KeyA',
  'KeyW',
  'KeyS',
  'KeyE',
  'KeyD',
  'KeyF',
  'KeyT',
  'KeyG',
  'KeyY',
  'KeyH',
  'KeyU',
  'KeyJ',
  'KeyK',
  'KeyO',
  'KeyL',
  'KeyP',
  'Semicolon',
  'Quote',
  'BracketRight',
  'Backslash',
]
const labels = [
  'A',
  'W',
  'S',
  'E',
  'D',
  'F',
  'T',
  'G',
  'Y',
  'H',
  'U',
  'J',
  'K',
  'O',
  'L',
  'P',
  ';',
  "' ",
  ']',
  '\\',
]
const natural = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24]
const black = [1, 3, 6, 8, 10, 13, 15, 18, 20, 22]
const keys = [...natural, ...black]
const pitchNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
function KeyboardView({ m }: { m: Synth }) {
  const { engine, labels: showLabels } = useStudio()
  const touches = useRef(new Map<number, number>())
  const base = (m.octave + 1) * 12
  // One bit per visible key keeps this keyboard idle while other groups play.
  const pressed = useSyncExternalStore(engine.subscribe, () =>
    keys.reduce((mask, k) => (engine.isPressed(m.id, base + k) ? mask | (1 << k) : mask), 0),
  )
  const keyOn = (id: number, pitch: number) => {
    if (touches.current.get(id) === pitch) return
    const token = 'pointer' + id
    engine.keyUp(token)
    touches.current.set(id, pitch)
    engine.keyDown(m.id, token, pitch)
  }
  const keyOff = (id: number) => {
    touches.current.delete(id)
    engine.keyUp('pointer' + id)
  }
  return (
    <div
      className="keyboard"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const key = (e.target as HTMLElement).closest<HTMLElement>('[data-pitch]')
        if (!key) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        keyOn(e.pointerId, +key.dataset.pitch!)
      }}
      onPointerMove={(e) => {
        if (!touches.current.has(e.pointerId)) return
        const key = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-pitch]')
        if (key && e.currentTarget.contains(key)) keyOn(e.pointerId, +key.dataset.pitch!)
      }}
      onLostPointerCapture={(e) => keyOff(e.pointerId)}
      onPointerUp={(e) => keyOff(e.pointerId)}
      onPointerCancel={(e) => keyOff(e.pointerId)}
    >
      {keys.map((k, i) => {
        const pitch = base + k
        const name = pitchNames[k % 12] + (m.octave + Math.floor(k / 12))
        const sharp = i >= natural.length
        const left = ((sharp ? natural.indexOf(k - 1) + 1 : i) * 100) / natural.length
        return (
          <button
            type="button"
            key={k}
            className={(sharp ? 'black' : 'white') + (pressed & (1 << k) ? ' pressed' : '')}
            aria-label={'Play ' + name}
            data-pitch={pitch}
            title={name + (labels[k] ? ' · ' + labels[k] : '')}
            style={{ left: left + '%' }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.repeat) engine.keyDown(m.id, 'enter', pitch)
            }}
            onKeyUp={(e) => {
              if (e.key === 'Enter') engine.keyUp('enter')
            }}
            onBlur={() => engine.keyUp('enter')}
          >
            {showLabels ? labels[k] : k % 12 === 0 ? name : ''}
          </button>
        )
      })}
    </div>
  )
}

function Knob({
  label,
  value,
  reset,
  onChange,
}: {
  label: string
  value: number
  reset: number
  onChange: (n: number) => void
}) {
  const [adjust, setAdjust] = useState(false)
  const drag = useRef({ x: 0, y: 0, value: 0 })
  const n = Math.round(value * 100)
  const set = (v: number) => onChange(clamp(Math.round(v * 100) / 100, 0, 1))
  return (
    <div className="knob-box">
      <div
        className="knob"
        role="slider"
        aria-label={label}
        title={label + ' ' + n + '% · Drag to adjust'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={n}
        tabIndex={0}
        onKeyDown={(e) => {
          if (['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].includes(e.key)) {
            e.preventDefault()
            set(value + (['ArrowUp', 'ArrowRight'].includes(e.key) ? 0.02 : -0.02))
          } else if (e.key === 'Home') set(0)
          else if (e.key === 'End') set(1)
        }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, value }
          e.currentTarget.setPointerCapture(e.pointerId)
          setAdjust(true)
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const d = drag.current
          set(d.value + (d.y - e.clientY + e.clientX - d.x) / (e.shiftKey ? 600 : 145))
        }}
        onLostPointerCapture={() => setAdjust(false)}
        onDoubleClick={() => set(reset)}
      >
        <svg viewBox="0 0 56 56" fill="none" strokeWidth="3.3" strokeLinecap="round">
          <circle
            cx="28"
            cy="28"
            r="24"
            stroke="#e6e6e9"
            pathLength="360"
            strokeDasharray="272 360"
            transform="rotate(134 28 28)"
          />
          <circle
            cx="28"
            cy="28"
            r="24"
            stroke="var(--accent)"
            pathLength="360"
            strokeDasharray={value * 272 + ' 360'}
            transform="rotate(134 28 28)"
          />
        </svg>
        <div className="knob-cap">
          <i style={{ transform: 'rotate(' + (-136 + 272 * value) + 'deg)' }} />
        </div>
      </div>
      <span>{adjust ? n + '%' : label}</span>
    </div>
  )
}

const names = { sine: 'Sine', triangle: 'Triangle', square: 'Square', sawtooth: 'Sawtooth' }
function wavePath(kind: Patch['wave']) {
  const points = []
  for (let i = 0; i <= 144; i++) {
    const t = i / 72,
      s = Math.sin(t * 2 * Math.PI)
    const v =
      kind === 'sine'
        ? s
        : kind === 'triangle'
          ? (Math.asin(s) * 2) / Math.PI
          : kind === 'square'
            ? s >= 0
              ? 1
              : -1
            : 2 * ((t + 0.5) % 1) - 1
    points.push((i ? 'L' : 'M') + i + ' ' + (21 - 15 * v).toFixed(2))
  }
  return points.join('')
}
export function SynthCard({ m }: { m: Synth }) {
  const { change, labels: showLabels, toggleLabels, selectedSynth, project } = useStudio()
  const target = selectedSynth === m.id && project.modules.filter((o) => o.kind === 'synth').length > 1
  const midi = useMidiInput(m)
  const patch = (value: Partial<Patch>, group?: string) =>
    change(m.id, { patch: { ...m.patch, ...value } }, group)
  return (
    <ModuleShell
      module={m}
      menu={(close) => (
        <>
          <Item
            icon={<Keyboard />}
            checked={showLabels}
            onClick={() => {
              toggleLabels()
              close()
            }}
          >
            Show key bindings
          </Item>
          <Item
            icon={midi.active ? <Unplug /> : <KeyboardMusic />}
            onClick={() => {
              midi.toggle()
              close()
            }}
          >
            {midi.active ? 'Disconnect MIDI' : 'Connect MIDI keyboard'}
          </Item>
          <div className="rule" />
        </>
      )}
    >
      <div className="synth-body">
        <div className="synth-settings">
          <Pop
            label="Waveform"
            align="left"
            className="wave-selector"
            panelClass="options"
            content={(close) =>
              WAVES.map((wave) => (
                <Item
                  key={wave}
                  onClick={() => {
                    patch({ wave })
                    close()
                  }}
                  checked={wave === m.patch.wave}
                >
                  {names[wave]}
                </Item>
              ))
            }
          >
            <span>
              {names[m.patch.wave]} <ChevronDown size={14} />
            </span>
            <svg viewBox="0 0 144 42" preserveAspectRatio="none">
              <path
                d={wavePath(m.patch.wave)}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Pop>
          <Knob
            label="Attack"
            value={m.patch.attack}
            reset={0.18}
            onChange={(attack) => patch({ attack }, m.id + 'attack')}
          />
          <Knob
            label="Cutoff"
            value={m.patch.cutoff}
            reset={0.67}
            onChange={(cutoff) => patch({ cutoff }, m.id + 'cutoff')}
          />
          <Knob
            label="Release"
            value={m.patch.release}
            reset={0.37}
            onChange={(release) => patch({ release }, m.id + 'release')}
          />
        </div>
        <div className="synth-options">
          <Stepper
            value={m.octave}
            label="octave"
            min={1}
            max={6}
            onChange={(octave) => change(m.id, { octave })}
          >
            Oct {m.octave}
          </Stepper>
          <button
            className={'arp' + (m.arp ? ' active' : '')}
            aria-label="Arpeggiator"
            aria-pressed={m.arp}
            title="Arpeggiator · Hold a chord to play in time with the clock"
            onClick={() => change(m.id, { arp: !m.arp })}
          >
            <AudioLines size={15} />
            Arp
          </button>
          {midi.control}
          <button
            className={'bindings' + (showLabels ? ' active' : '') + (target ? ' keys-target' : '')}
            aria-label="Toggle key bindings"
            title={target ? 'Computer keyboard active · Show key bindings' : 'Show computer key bindings'}
            aria-pressed={showLabels}
            onClick={toggleLabels}
          >
            <Keyboard size={17} />
          </button>
        </div>
        <KeyboardView m={m} />
        {midi.dialog}
      </div>
    </ModuleShell>
  )
}
