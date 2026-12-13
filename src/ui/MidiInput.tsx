import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Activity, ChevronDown, LoaderCircle, RefreshCw, Unplug } from 'lucide-react'
import type { Synth } from '../../shared/model.ts'
import { pitchName } from '../../shared/tab.ts'
import { inputName, unnamed, type MidiDevice } from '../audio/midiInput.ts'
import { macMidiKey, macSources, type MacPort } from '../audio/macMidi.ts'
import { Modal, useStudio } from './controls'
import './midi.css'

function MidiJack() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="currentColor">
      <circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="4.8" cy="10" r="1.1" />
      <circle cx="6.4" cy="6.4" r="1.1" />
      <circle cx="10" cy="4.8" r="1.1" />
      <circle cx="13.6" cy="6.4" r="1.1" />
      <circle cx="15.2" cy="10" r="1.1" />
      <rect x="8.7" y="14.8" width="2.6" height="4" rx="1" />
    </svg>
  )
}

function InputButton({ id, open }: { id: string; open: () => void }) {
  const {
    engine: { midi },
  } = useStudio()
  useSyncExternalStore(midi.subscribe, midi.snapshot)
  const route = midi.route(id)
  const status = midi.status(id)
  const notes = midi.notes(id)
  const last = notes.at(-1)
  const channel = route?.channel ? 'Channel ' + route.channel : 'All channels'
  const detail =
    status === 'failed'
      ? 'Retry'
      : status === 'waiting'
        ? 'Offline'
        : status === 'opening'
          ? 'Opening…'
          : last
            ? pitchName(last.key) + (notes.length > 1 ? ' +' + (notes.length - 1) : '')
            : route?.name
  const label = route
    ? [route.name, channel, status, ...notes.map((n) => pitchName(n.key) + ' · velocity ' + n.velocity)].join(
        ' · ',
      )
    : 'Connect a MIDI controller'
  return (
    <button
      className={'midi-in ' + status + (last ? ' receiving' : '')}
      title={label}
      aria-label="MIDI In"
      aria-description={label}
      aria-haspopup="dialog"
      onClick={open}
    >
      {route ? <i className="midi-light" /> : <MidiJack />}
      MIDI In
      {detail && <span className="midi-detail">{detail}</span>}
      <ChevronDown size={13} />
    </button>
  )
}

type Setup = 'requesting' | 'ready' | { error: string }

function InputCheck({
  port,
  channel,
  assigned,
}: {
  port: MidiDevice | null
  channel: number
  assigned?: string
}) {
  const {
    engine: { midi },
  } = useStudio()
  const [testing, setTesting] = useState(false)
  useEffect(() => {
    if (testing && !assigned) return midi.testInput(port)
  }, [testing, assigned, midi, port])
  useSyncExternalStore(midi.subscribe, midi.snapshot)
  if (!testing && !assigned)
    return (
      <div className="midi-monitor midi-signal">
        <button onClick={() => setTesting(true)}>
          <Activity size={15} />
          Test input
        </button>
        <span>Check for notes before connecting.</span>
      </div>
    )
  const status = midi.status(assigned)
  const recent = status === 'connected' ? midi.recentNotes(assigned) : []
  const last = recent.at(-1)
  const filtered = (incoming: number) => channel !== 0 && incoming !== channel
  const mismatch = recent.some((note) => filtered(note.channel))
  return (
    <div className={'midi-monitor' + (last && !filtered(last.channel) ? ' detected' : '')}>
      <div className="midi-signal">
        <Activity size={17} />
        <span role="status">
          {status === 'failed' ? (
            'Couldn’t open this input.'
          ) : status === 'opening' ? (
            'Opening input…'
          ) : status === 'waiting' ? (
            'Waiting for the controller…'
          ) : last ? (
            <>
              {pitchName(last.key)} · Channel {last.channel} · Velocity {last.velocity}
            </>
          ) : assigned ? (
            'Play a key to check the connection.'
          ) : (
            'Press a key or tap a pad. This test is silent.'
          )}
        </span>
        {testing && <button onClick={() => setTesting(false)}>Stop test</button>}
      </div>
      {last && (
        <div className="midi-history">
          <ol aria-label="Recent MIDI notes">
            {recent.map((note) => (
              <li
                key={note.sequence}
                className={filtered(note.channel) ? 'filtered' : ''}
                aria-label={`${pitchName(note.key)}, channel ${note.channel}, velocity ${note.velocity}${filtered(note.channel) ? ', filtered' : ''}`}
                title={`Velocity ${note.velocity}${filtered(note.channel) ? ' · Filtered' : ''}`}
              >
                {pitchName(note.key)}
                <small>Ch {note.channel}</small>
              </li>
            ))}
          </ol>
          <button onClick={() => midi.clearRecent(assigned)} aria-label="Clear recent notes">
            Clear
          </button>
        </div>
      )}
      {mismatch && (
        <div className="midi-filter-hint" role="status">
          The selected channel filters out the outlined notes. Choose All channels to hear both keys and pads.
        </div>
      )}
    </div>
  )
}

function MidiSetup({
  synth,
  stage,
  close,
  mac,
  choose,
}: {
  synth: Synth
  stage: Setup
  close: () => void
  mac?: MacPort[]
  choose: (local: boolean) => void
}) {
  const { engine } = useStudio()
  const midi = engine.midi
  useSyncExternalStore(midi.subscribe, midi.snapshot)
  const route = midi.route(synth.id)
  const [choice, setChoice] = useState<string | null | undefined>(
    !!route?.mac === !!mac ? route?.port : undefined,
  )
  const [channel, setChannel] = useState(route?.channel ?? 0)
  const devices = mac ?? midi.devices
  const selected = choice === undefined ? devices[0]?.id : choice
  const port = devices.find((p) => p.id === selected)
  const status = midi.status(synth.id)
  const assigned = route && route.port === selected && !!route.mac === !!mac
  const same = assigned && route.channel === channel
  const missing = selected !== null && !port
  const available = devices.length > 0 && !missing
  const apply = () => {
    if (available && (!same || status === 'failed')) engine.connectMidi(synth.id, port ?? null, channel)
    close()
  }
  return (
    <Modal title="MIDI input" close={close} className="midi-setup">
      {macMidiKey() && (
        <div className="midi-backend" role="group" aria-label="Input source">
          <button aria-pressed={!!mac} onClick={() => choose(true)}>
            Mac MIDI
          </button>
          <button aria-pressed={!mac} onClick={() => choose(false)}>
            Web MIDI
          </button>
          {mac && stage === 'ready' && available && (
            <button
              aria-label="Refresh MIDI devices"
              title="Refresh MIDI devices"
              onClick={() => choose(true)}
            >
              <RefreshCw size={14} />
            </button>
          )}
        </div>
      )}
      {stage === 'requesting' ? (
        <div className="midi-request" role="status">
          <LoaderCircle className="spin" size={16} />
          {mac ? 'Looking for Mac MIDI inputs…' : 'Waiting for MIDI access…'}
        </div>
      ) : typeof stage === 'object' ? (
        <p role="alert">{stage.error}</p>
      ) : (
        <>
          {devices.length > 0 && (
            <div className="midi-fields">
              <label>
                Controller
                <select
                  value={selected === null ? '' : selected}
                  onChange={(e) => setChoice(e.target.value || null)}
                >
                  {missing && (
                    <option value={selected} disabled>
                      Device offline
                    </option>
                  )}
                  {devices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {inputName(p, devices)}
                    </option>
                  ))}
                  {!mac && <option value="">All inputs</option>}
                </select>
              </label>
              <label>
                Channel
                <select value={channel} onChange={(e) => setChannel(+e.target.value)}>
                  <option value={0}>All channels</option>
                  {Array.from({ length: 16 }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      Channel {i + 1}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {same && status === 'failed' ? (
            <p role="alert">Couldn’t open this input. Close other apps using the controller and try again.</p>
          ) : !available ? (
            <p role="status">
              <b>
                {selected
                  ? (route?.port === selected ? route.name : 'Selected controller') + ' is offline'
                  : 'No MIDI inputs found'}
              </b>
              Plug in your controller or pair it in your device settings.{' '}
              {mac ? 'Then press Refresh.' : 'This list updates automatically.'}
            </p>
          ) : (
            <>
              {port && unnamed(port) && (
                <p className="midi-hint">
                  The browser couldn’t read this input’s name.{' '}
                  {macMidiKey()
                    ? 'Try Mac MIDI if no notes arrive.'
                    : 'If no notes arrive, reconnect the keyboard and try reopening this project in Chrome or Edge.'}
                </p>
              )}
              <InputCheck
                key={selected ?? 'all'}
                port={port ?? null}
                channel={channel}
                assigned={assigned ? synth.id : undefined}
              />
              <p>
                Play <strong>{synth.name}</strong> with your controller. To record, connect the synth to an
                armed track and press Record.
              </p>
            </>
          )}
          <p className="midi-local">
            {mac && 'Mac MIDI reads the selected input directly on this Mac. '}This input choice lasts until
            you reload or close the page.
          </p>
        </>
      )}
      <div className="actions">
        {route && (
          <button
            className="secondary"
            onClick={() => {
              midi.disconnect(synth.id)
              close()
            }}
          >
            <Unplug size={14} />
            Disconnect
          </button>
        )}
        {stage === 'requesting' ? (
          <button key="pending" className="secondary" onClick={close}>
            Cancel
          </button>
        ) : typeof stage === 'object' || !available ? (
          <button className="primary" onClick={() => choose(!!mac)}>
            {typeof stage === 'object' ? 'Try again' : 'Refresh'}
          </button>
        ) : (
          <button className="primary" onClick={apply}>
            {same ? (status === 'failed' ? 'Retry' : 'Done') : route ? 'Apply' : 'Connect'}
          </button>
        )}
      </div>
    </Modal>
  )
}

export function useMidiInput(synth: Synth) {
  const { engine } = useStudio()
  const midi = engine.midi
  const status = useSyncExternalStore(midi.subscribe, () => midi.status(synth.id))
  const [stage, setStage] = useState<Setup>()
  const [mac, setMac] = useState<MacPort[]>()
  const request = useRef<AbortController | undefined>(undefined)
  const quickConnect = useRef(false)
  useEffect(() => {
    if (status === 'failed') engine.notice('Couldn’t open the MIDI input. Select MIDI In to retry.')
    if (status === 'connected' && quickConnect.current) engine.notice('MIDI keyboard connected')
    if (status !== 'opening') quickConnect.current = false
  }, [engine, status])
  useEffect(
    () => () => {
      request.current?.abort()
      midi.stopWatchingIfIdle()
    },
    [midi],
  )
  const close = () => {
    request.current?.abort()
    setStage(undefined)
    midi.stopWatchingIfIdle()
  }
  const open = async (
    quick = false,
    local = !!macMidiKey() && (!midi.route(synth.id) || !!midi.route(synth.id)?.mac),
  ) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setStage('requesting')
    if (local) {
      setMac([])
      try {
        const inputs = await macSources(controller.signal)
        if (controller.signal.aborted) return
        setMac(inputs)
        setStage('ready')
      } catch {
        if (!controller.signal.aborted)
          setStage({ error: 'Couldn’t list Mac MIDI inputs. Reload the project or choose Web MIDI.' })
      }
      return
    }
    setMac(undefined)
    const access = await engine.requestMidi()
    if (controller.signal.aborted) return
    if (typeof access === 'string') {
      setStage({ error: access })
      return
    }
    if (access) midi.watch(access)
    if (quick && midi.devices.length === 1) {
      quickConnect.current = true
      engine.connectMidi(synth.id, midi.devices[0])
      setStage(undefined)
    } else setStage('ready')
  }
  return {
    active: status !== 'off',
    toggle: () => (status === 'off' ? void open(true) : midi.disconnect(synth.id)),
    control: <InputButton id={synth.id} open={() => void open()} />,
    dialog: stage && (
      <MidiSetup
        key={mac ? 'mac' : 'web'}
        synth={synth}
        stage={stage}
        mac={mac}
        close={close}
        choose={(local) => {
          midi.stopWatchingIfIdle()
          void open(false, local)
        }}
      />
    ),
  }
}
