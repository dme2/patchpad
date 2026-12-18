import { useCallback, useEffect, useRef, useState } from 'react'
import { Headphones, LoaderCircle, Mic, RefreshCw, Square, Volume2 } from 'lucide-react'
import { setInput, type Port } from '../../shared/model.ts'
import type { Microphone } from '../audio/capture.ts'
import {
  canRouteOutput,
  modes,
  openInput,
  outputError,
  outputPicker,
  ports,
  stopStream,
  systemAudio,
  type AudioPort,
  type InputMode,
} from '../audio/devices.ts'
import { Modal, useAudioSettings, useStudio } from './controls'
import './audioDevices.css'

function DevicePicker({
  label,
  selected,
  options,
  disabled,
  choose,
}: {
  label: string
  selected: AudioPort
  options: AudioPort[]
  disabled?: boolean
  choose: (port: AudioPort) => void
}) {
  const current = options.find((device) => device.id === selected.id)
  return (
    <select
      aria-label={label}
      title={current?.label ?? selected.label}
      disabled={disabled}
      value={selected.id}
      onChange={(e) => choose(options.find((device) => device.id === e.target.value) ?? systemAudio)}
    >
      <option value="">{systemAudio.label}</option>
      {selected.id && !current && (
        <option disabled value={selected.id}>
          {selected.label} · Saved
        </option>
      )}
      {options.map((device) => (
        <option key={device.id} value={device.id}>
          {device.label}
        </option>
      ))}
    </select>
  )
}

function InputMeter({ mic }: { mic?: Microphone }) {
  const [peak, setPeak] = useState(0)
  useEffect(() => {
    if (!mic) {
      setPeak(0)
      return
    }
    const timer = window.setInterval(() => setPeak(mic.level), 55)
    return () => clearInterval(timer)
  }, [mic])
  const db = Math.max(-60, Math.min(0, 20 * Math.log10(peak)))
  const text = db <= -60 ? '−∞ dB' : Math.round(db) + ' dB'
  return (
    <div
      className="input-meter"
      role="meter"
      aria-label="Input level"
      aria-valuenow={Math.round(db)}
      aria-valuemin={-60}
      aria-valuemax={0}
      aria-valuetext={text}
    >
      <div>
        <i style={{ width: (1 + db / 60) * 100 + '%' }} />
      </div>
      <span>{mic ? text : 'Level'}</span>
    </div>
  )
}

export function AudioDevicesDialog({ port, close }: { port?: Port; close: () => void }) {
  const { engine, edit, project } = useStudio()
  const recorder = port && project.modules.find((m) => m.id === port.module)
  const title =
    recorder?.kind === 'recorder' && port?.track !== undefined
      ? recorder.tracks[port.track]?.title
      : undefined
  const { input, output, mode } = useAudioSettings()
  const [list, setList] = useState<MediaDeviceInfo[]>([])
  const [listing, setListing] = useState(true)
  const [inputError, setInputError] = useState('')
  const [speakerError, setSpeakerError] = useState('')
  const [checking, setChecking] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [mic, setMic] = useState<Microphone>()
  const active = useRef<Microphone | undefined>(undefined)
  const permissionStream = useRef<MediaStream | undefined>(undefined)
  const session = useRef(0)
  const scan = useRef(0)
  const media = navigator.mediaDevices
  const routeable = canRouteOutput()
  const pickOutput = outputPicker()
  const inputs = ports(list, 'audioinput')
  const outputs = ports(list, 'audiooutput')
  const needsAccess = !list.some((d) => d.kind === 'audioinput' && d.label && d.deviceId)
  const refresh = useCallback(async () => {
    const id = ++scan.current
    setListing(true)
    try {
      const found = await media?.enumerateDevices?.()
      if (id === scan.current) setList(found ?? [])
    } catch {
      if (id === scan.current) setInputError('Couldn’t list devices. Check site permissions and refresh.')
    } finally {
      if (id === scan.current) setListing(false)
    }
  }, [media])

  useEffect(() => {
    void refresh()
    const release = () => {
      session.current++
      if (permissionStream.current) stopStream(permissionStream.current)
      permissionStream.current = undefined
      active.current?.stop(0)
      active.current = undefined
      setMic(undefined)
      setChecking(false)
    }
    media?.addEventListener?.('devicechange', refresh)
    window.addEventListener('pagehide', release)
    return () => {
      scan.current++
      release()
      media?.removeEventListener?.('devicechange', refresh)
      window.removeEventListener('pagehide', release)
    }
  }, [media, refresh])

  const stop = () => {
    active.current?.stop(0)
    active.current = undefined
    setMic(undefined)
  }
  async function checkInput(test: boolean) {
    const id = session.current
    setInputError('')
    setChecking(true)
    try {
      if (!test) {
        // Some browsers reveal names only while a stream is open.
        const stream = await openInput(systemAudio, 'mono')
        try {
          if (session.current === id) {
            permissionStream.current = stream
            await refresh()
          }
        } finally {
          stopStream(stream)
          if (permissionStream.current === stream) permissionStream.current = undefined
        }
        return
      }
      const opened = await engine.openAudioInput()
      if (id !== session.current) {
        opened.stop(0)
        return
      }
      active.current = opened
      setMic(opened)
      opened.onError = (error) => {
        setInputError(error)
        stop()
      }
      void refresh()
    } catch (error) {
      if (id === session.current) setInputError((error as Error).message)
    } finally {
      if (id === session.current) setChecking(false)
    }
  }
  async function switchOutput(next?: AudioPort) {
    const id = session.current
    setSwitching(true)
    setSpeakerError('')
    try {
      if (!next && pickOutput) {
        // Firefox requires this prompt to originate in a user gesture.
        const selected = await pickOutput()
        if (id !== session.current) return
        next =
          !selected.deviceId || selected.deviceId === 'default'
            ? systemAudio
            : { id: selected.deviceId, label: selected.label || 'Selected output' }
        void refresh()
      }
      if (next) await engine.selectOutput(next)
    } catch (error) {
      setSpeakerError(outputError(error))
    } finally {
      setSwitching(false)
    }
  }
  const setSource = (device: AudioPort, channels: InputMode) => {
    stop()
    setInputError('')
    engine.devices.setInput(device, channels)
  }
  const useTrack = () => {
    if (port) edit((p) => setInput(p, port, 'mic'))
    close()
  }
  const inputAvailable = !!media?.getUserMedia

  return (
    <Modal title="Audio devices" close={close} className="audio-devices">
      <section>
        <div className="device-heading">
          <h3>
            <Mic size={17} />
            Input
          </h3>
          {inputAvailable && needsAccess && (
            <button
              className="device-link"
              disabled={checking || !!mic}
              onClick={() => void checkInput(false)}
            >
              Allow access
            </button>
          )}
        </div>
        <div className="device-fields">
          <DevicePicker
            label="Audio input"
            selected={input}
            options={inputs}
            disabled={checking || !inputAvailable}
            choose={(d) => setSource(d, 'mono')}
          />
          <select
            aria-label="Input channels"
            disabled={checking || !inputAvailable}
            value={mode}
            onChange={(e) => setSource(input, e.target.value as InputMode)}
          >
            {Object.entries(modes).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </div>
        {inputAvailable ? (
          <>
            <div className="device-test">
              <button
                className="secondary"
                disabled={checking}
                onClick={() => (mic ? stop() : void checkInput(true))}
              >
                {checking ? (
                  <LoaderCircle className="spin" size={14} />
                ) : mic ? (
                  <Square size={13} />
                ) : (
                  <Mic size={14} />
                )}
                {mic ? 'Stop test' : 'Test input'}
              </button>
              <InputMeter mic={mic} />
            </div>
            {mic ? (
              <p role="status">Listening for levels only. No sound is saved or played back.</p>
            ) : needsAccess && !listing ? (
              <p>Allow microphone access to list microphones and interfaces.</p>
            ) : input.id && !listing && !inputs.some((d) => d.id === input.id) ? (
              <p>The saved input isn’t listed. Reconnect it or choose another device.</p>
            ) : null}
          </>
        ) : (
          <p>Audio input needs HTTPS or localhost and a browser with microphone support.</p>
        )}
        {inputError && <p role="alert">{inputError}</p>}
      </section>
      <section>
        <div className="device-heading">
          <h3>
            <Headphones size={17} />
            Output
          </h3>
          {routeable && pickOutput && (
            <button className="device-link" disabled={switching} onClick={() => void switchOutput()}>
              Choose output…
            </button>
          )}
        </div>
        <div className="device-fields playback">
          <DevicePicker
            label="Audio output"
            selected={output}
            options={outputs}
            disabled={switching || !routeable}
            choose={(d) => void switchOutput(d)}
          />
          <button
            className="secondary"
            disabled={switching || playing}
            onClick={async () => {
              setSpeakerError('')
              setPlaying(true)
              try {
                await engine.testOutput()
                window.setTimeout(() => setPlaying(false), 550)
              } catch {
                setPlaying(false)
                setSpeakerError('Couldn’t play the test sound. Check the selected output.')
              }
            }}
          >
            {switching ? <LoaderCircle className="spin" size={15} /> : <Volume2 size={15} />}
            {playing ? 'Playing…' : 'Test output'}
          </button>
        </div>
        {!routeable ? (
          <p>
            This browser follows your system output. Choose speakers in your computer or phone’s sound
            settings.
          </p>
        ) : (
          !outputs.length &&
          !listing && (
            <p>
              {pickOutput
                ? 'Choose speakers or an interface in the browser prompt.'
                : 'Allow microphone access to reveal output devices, or use your system sound settings.'}
            </p>
          )
        )}
        {speakerError && <p role="alert">{speakerError}</p>}
      </section>
      <p className="device-note">
        {port
          ? 'This will arm track ' + (port.track! + 1) + (title ? ' (“' + title + '”)' : '') + '. '
          : 'To record, select this input in a track menu. '}
        All projects in this browser use these settings.
      </p>
      <div className="actions">
        <button
          className="device-link"
          disabled={listing || checking || !media?.enumerateDevices}
          onClick={() => {
            setInputError('')
            setSpeakerError('')
            void refresh()
          }}
        >
          <RefreshCw size={14} className={listing ? 'spin' : ''} />
          Refresh devices
        </button>
        <button className="primary" onClick={useTrack} disabled={switching || (!!port && !inputAvailable)}>
          {port ? 'Use on track ' + (port.track! + 1) : 'Done'}
        </button>
      </div>
    </Modal>
  )
}
