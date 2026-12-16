import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ALargeSmall, Check, Metronome, Play, Square, Cable, Unplug } from 'lucide-react'
import { clamp, CLOCK_RATES, TEMPO_MAX, TEMPO_MIN, type BoardModule, type Note } from '../../shared/model.ts'
import { IconButton, Item, Modal, Pop, Stepper, useMode, useModuleState, useStudio } from './controls'
import { ModuleShell } from './Module'

export function NoteCard({ m }: { m: Note }) {
  const { change, project, engine } = useStudio()
  const target = project.modules.find((o) => o.id === m.target)
  return (
    <ModuleShell
      module={m}
      controls={
        <Pop
          label="Note color"
          className="color-dot"
          panelClass="swatches"
          content={(close) =>
            (['lemon', 'peach', 'mint', 'lilac'] as const).map((color) => (
              <IconButton
                key={color}
                className={color}
                label={color}
                onClick={() => {
                  change(m.id, { color })
                  close()
                }}
              >
                {m.color === color && <Check size={15} />}
              </IconButton>
            ))
          }
        >
          <span />
        </Pop>
      }
      menu={(close) => (
        <>
          <Item
            icon={<ALargeSmall />}
            checked={m.handwriting}
            onClick={() => {
              change(m.id, { handwriting: !m.handwriting })
              close()
            }}
          >
            Handwriting
          </Item>
          {target && (
            <Item
              icon={<Unplug />}
              disabled={engine.locked}
              onClick={() => {
                change(m.id, { target: undefined })
                close()
              }}
            >
              Detach from {target.name}
            </Item>
          )}
          <div className="rule" />
        </>
      )}
    >
      <textarea
        className={m.handwriting ? 'handwriting' : ''}
        aria-label={m.name + ' text'}
        value={m.text}
        placeholder="Jot down an idea…"
        spellCheck={false}
        maxLength={12000}
        onChange={(e) => change(m.id, { text: e.target.value }, m.id + 'text')}
      />
    </ModuleShell>
  )
}

export function Tap({ close }: { close?: () => void }) {
  const { edit } = useStudio()
  const engine = useMode()
  const taps = useRef<number[]>([])
  const [count, setCount] = useState(0)
  const previous = useRef<number>(0)
  useEffect(() => () => clearTimeout(previous.current), [])
  return (
    <button
      className="tap"
      disabled={engine.locked}
      onClick={() => {
        const now = performance.now()
        if (now - (taps.current.at(-1) ?? 0) > 1600) taps.current = []
        const entries = (taps.current = [...taps.current.slice(-5), now])
        setCount(entries.length)
        if (entries.length > 1) {
          const tempo = clamp(
            Math.round((60000 * (entries.length - 1)) / (now - entries[0])),
            TEMPO_MIN,
            TEMPO_MAX,
          )
          edit((p) => ({ ...p, tempo }), 'tap')
        }
        clearTimeout(previous.current)
        previous.current = window.setTimeout(() => {
          setCount(0)
          if (entries.length > 2) close?.()
        }, 1700)
      }}
    >
      {count ? 'Tap again' : 'Tap tempo'}
    </button>
  )
}
export function TempoControl() {
  const { project, edit } = useStudio()
  const engine = useMode()
  const [entry, setEntry] = useState<string>()
  const change = (value: number) =>
    edit((p) => ({ ...p, tempo: clamp(Math.round(value), TEMPO_MIN, TEMPO_MAX) }), 'tempo')
  return (
    <Stepper
      label="tempo"
      value={project.tempo}
      min={TEMPO_MIN}
      max={TEMPO_MAX}
      onChange={change}
      disabled={engine.locked}
    >
      <label>
        <input
          inputMode="numeric"
          aria-label="Tempo in BPM"
          disabled={engine.locked}
          value={entry ?? project.tempo}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setEntry(e.target.value.replace(/\D/g, '').slice(0, 3))}
          onBlur={() => {
            if (entry) change(+entry)
            setEntry(undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              change(project.tempo + (e.key === 'ArrowUp' ? 1 : -1))
              setEntry(undefined)
            }
          }}
        />{' '}
        BPM
      </label>
    </Stepper>
  )
}
export function ClickToggle() {
  const { project, edit } = useStudio()
  return (
    <IconButton
      label="Metronome"
      className={project.click ? 'active' : ''}
      aria-pressed={project.click}
      onClick={() => edit((p) => ({ ...p, click: !p.click }))}
    >
      <Metronome size={18} />
    </IconButton>
  )
}
export function ClockCard({ m }: { m: Extract<BoardModule, { kind: 'clock' }> }) {
  const engine = useMode()
  const { change } = useStudio()
  const [outputs, setOutputs] = useState<MIDIOutput[]>()
  const sending = engine.clock?.module === m.id
  const state = useModuleState(m.id)
  const active = engine.counting || state !== 'stopped'
  const beat = useSyncExternalStore(engine.subscribe, () =>
    engine.counting ? engine.countBeat - 1 : state === 'playing' ? Math.floor(engine.beatFor(m.id)) % 4 : -1,
  )
  const chooseOutput = async () => {
    if (!navigator.requestMIDIAccess) {
      engine.notice('Web MIDI is unavailable in this browser. Try Chrome over HTTPS or localhost.')
      return
    }
    try {
      const midi = await navigator.requestMIDIAccess()
      setOutputs([...midi.outputs.values()])
    } catch {
      engine.notice('Could not open MIDI outputs. Check browser permissions.')
    }
  }
  return (
    <ModuleShell
      module={m}
      controls={
        <>
          {sending && (
            <IconButton label="Disconnect MIDI clock" className="active" onClick={engine.disconnectClock}>
              <Cable size={16} />
            </IconButton>
          )}
          <ClickToggle />
        </>
      }
      menu={(close) => (
        <>
          {sending ? (
            <Item
              icon={<Unplug />}
              onClick={() => {
                engine.disconnectClock()
                close()
              }}
            >
              Disconnect MIDI clock
            </Item>
          ) : (
            <Item
              icon={<Cable />}
              onClick={() => {
                close()
                void chooseOutput()
              }}
            >
              Send MIDI clock…
            </Item>
          )}
          <div className="rule" />
        </>
      )}
    >
      {outputs && (
        <Modal title="MIDI clock output" close={() => setOutputs(undefined)}>
          {!!outputs.length ? (
            <>
              <p>
                Choose a device to receive MIDI clock and transport messages when this clock’s group plays or
                the whole board plays or records. This choice lasts until you close the page.
              </p>
              <div className="midi-outputs">
                {outputs.map((out, i) => (
                  <Item
                    key={out.id}
                    icon={<Cable />}
                    onClick={() => {
                      setOutputs(undefined)
                      void engine.connectClock(m.id, out)
                    }}
                  >
                    {out.name || 'MIDI output ' + (i + 1)}
                  </Item>
                ))}
              </div>
            </>
          ) : (
            <p>
              No MIDI outputs found. Connect a device and try again. The board stays in sync without an
              external clock.
            </p>
          )}
        </Modal>
      )}
      <div className="clock-body">
        <div className="beat-lights">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={active && beat === i ? 'lit' : ''} />
          ))}
        </div>
        <TempoControl />
        <div className="clock-controls">
          <Tap />
          <IconButton
            label={active ? 'Stop clock' : 'Start clock'}
            disabled={engine.locked}
            onClick={() => engine.toggleModule(m.id)}
          >
            {active ? <Square size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
          </IconButton>
        </div>
        <div
          className="clock-rate"
          role="group"
          aria-label="Cable rate"
          title="Sets the speed of connected drum patterns, tabs and arpeggiators"
        >
          <span>Rate</span>
          {CLOCK_RATES.map((rate) => (
            <button
              key={rate}
              disabled={engine.locked}
              aria-label={rate === 0.5 ? 'Half speed' : rate === 2 ? 'Double speed' : 'Normal speed'}
              aria-pressed={m.rate === rate}
              onClick={() => change(m.id, { rate })}
            >
              {rate === 0.5 ? '½' : rate}×
            </button>
          ))}
        </div>
      </div>
    </ModuleShell>
  )
}
