import {
  allAudio,
  clamp,
  clockRate,
  findSource,
  mapTracks,
  type AudioClip,
  type Drums,
  type Patch,
  type Port,
  type Project,
  type Synth,
  type Tab,
} from '../../shared/model.ts'
import { TAB_PATCH } from '../../shared/tab.ts'
import type { Session } from '../session.ts'
import { Microphone, storeAudio } from './capture.ts'
import { MidiClock } from './midiClock'
import { MidiInputs, type MidiDevice } from './midiInput.ts'
import { Take } from './take.ts'
import { download, encodeWave } from './codec.ts'
import {
  hasSolo,
  isAudible,
  output,
  playDrum,
  playVoice,
  projectSeconds,
  schedule,
  secondsPerBeat,
  type Release,
} from './sound.ts'

type State = 'stopped' | 'loading' | 'playing' | 'paused' | 'recording' | 'saving'
type Key = { id: string; key: number; velocity: number; off?: Release }
type Flash = { id: string; key: number; start: number; end: number }

function audioAssignments(p: Project) {
  const clips: string[] = []
  for (const m of p.modules)
    if (m.kind === 'recorder') {
      m.tracks.forEach((t, i) => {
        if (t.clip?.kind === 'audio') clips.push(m.id + ':' + i + ':' + t.clip.asset)
      })
    }
  return clips.sort().join(',')
}

export class Engine {
  session: Session
  state: State = 'stopped'
  beat = 0
  time = 0
  take?: Take
  mic?: Microphone
  notice: (text: string) => void = () => {}
  private ctx?: AudioContext
  private master?: AudioNode
  private bus?: GainNode
  private mixer = new Map<string, GainNode>()
  private buffers = new Map<string, AudioBuffer>()
  private timer?: number
  private zero = 0
  private through = 0
  private pass = 0
  private initial = true
  private tempo = 0
  private bars = 0
  private listeners = new Set<() => void>()
  private sequence = 0
  private generation = 0
  private held = new Map<string, Key>()
  private flashing: Flash[] = []
  private arpThrough = 0
  private arpOrigin = 0
  readonly midi: MidiInputs
  clock?: MidiClock
  importing = false
  exporting = false

  constructor(session: Session) {
    this.session = session
    this.midi = new MidiInputs(this.keyDown, this.keyUp)
    window.addEventListener('blur', () => this.releaseKeys())
    window.addEventListener('pagehide', () => {
      void this.stop()
    })
    let audioLayout = audioAssignments(session.project)
    session.subscribe(() => {
      // Buffer sources play for a whole pass. Clearing or undoing an audio
      // clip needs to retire those sources and schedule from the current beat.
      const nextLayout = audioAssignments(session.project)
      const changed = audioLayout !== nextLayout
      audioLayout = nextLayout
      if (changed && this.state === 'playing' && !this.draft) {
        this.pause()
        void this.start(false)
      }
      if (!this.active) {
        this.beat = Math.min(this.beat, this.p.bars * 4)
        this.time = this.beat * secondsPerBeat(this.p)
      }
      if (this.clock && !session.project.modules.some((m) => m.id === this.clock?.module))
        this.disconnectClock()
      for (const id of this.midi.targets)
        if (findSource(session.project, id)?.kind !== 'synth') this.midi.disconnect(id)
    })
  }
  // The piano roll can preview its unsaved changes against the rest of the board.
  private draft?: Project
  private get p() {
    return this.draft ?? this.session.project
  }
  previewProject(project?: Project) {
    this.draft = project
  }
  previewPitch(patch: Patch, key: number, velocity: number) {
    const ctx = this.getContext()
    const release = playVoice(this.master!, patch, key, velocity, 0.65, ctx.currentTime)
    release(ctx.currentTime + 0.22)
  }
  get active() {
    return this.state === 'playing' || this.state === 'recording'
  }
  get recording() {
    return this.state === 'recording'
  }
  get busy() {
    return this.state === 'saving' || this.state === 'loading' || this.importing
  }
  get locked() {
    return this.busy || this.recording
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.sequence
  private update() {
    this.sequence++
    for (const fn of this.listeners) fn()
  }
  private getContext() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.master = output(this.ctx)
    }
    if (this.ctx.state !== 'running') void this.ctx.resume()
    return this.ctx
  }
  private async prepare(p: Project, ctx: AudioContext) {
    const required = allAudio(p)
    for (const key of this.buffers.keys()) if (!required.has(key)) this.buffers.delete(key)
    await Promise.all(
      [...required].map(async (key) => {
        if (this.buffers.has(key)) return
        const bytes = await this.session.audio(key)
        this.buffers.set(key, await ctx.decodeAudioData(bytes))
      }),
    )
  }
  private beginTimer() {
    if (this.timer === undefined) this.timer = window.setInterval(this.tick, 25)
  }
  private makeBus() {
    const ctx = this.ctx!
    if (this.bus) {
      this.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.005)
      const old = this.bus
      setTimeout(() => old.disconnect(), 60)
    }
    this.mixer.clear()
    this.bus = ctx.createGain()
    this.bus.connect(this.master!)
  }
  private trackBus = (id: string, volume: number) => {
    let node = this.mixer.get(id)
    if (!node) {
      node = this.ctx!.createGain()
      node.gain.value = volume
      node.connect(this.bus!)
      this.mixer.set(id, node)
    }
    if (node.gain.value !== volume) node.gain.setTargetAtTime(volume, this.ctx!.currentTime, 0.006)
    return node
  }
  private setStart(startBeat: number, lead = 0.035) {
    this.makeBus()
    this.tempo = this.p.tempo
    this.bars = this.p.bars
    this.beat = startBeat >= this.bars * 4 ? 0 : startBeat
    this.time = this.beat * secondsPerBeat(this.p)
    this.through = this.time
    this.pass = 0
    this.initial = true
    this.zero = this.ctx!.currentTime + lead - this.time
    if (!this.draft) this.clock?.start(this.tempo, this.zero, this.beat, this.ctx!.currentTime)
    this.arpOrigin = this.zero
    this.arpThrough = this.zero + this.time
    this.flashing = []
  }
  toggle = () => {
    if (this.recording) void this.stop()
    else if (this.active) this.pause()
    else void this.start(false)
  }
  record = () => {
    if (this.recording) void this.stop()
    else void this.start(true)
  }
  async start(recording: boolean) {
    if (this.busy || this.recording) return
    const armed = this.p.modules.flatMap((m) =>
      m.kind === 'recorder' ? m.tracks.filter((t) => t.armed && t.source) : [],
    )
    if (recording && !armed.length) {
      this.notice('Connect an instrument or choose a microphone, then arm a track.')
      return
    }
    if (this.active) this.pause()
    const generation = ++this.generation
    this.state = 'loading'
    this.update()
    try {
      const ctx = this.getContext()
      await ctx.resume()
      // Some output devices resolve resume() before the first audio block. A
      // take cannot be timed until we observe a running sample clock.
      const first = ctx.currentTime
      const deadline = performance.now() + 4000
      while (ctx.currentTime === first) {
        if (generation !== this.generation) return
        if (performance.now() > deadline)
          throw new Error('Audio did not start. Check your output device and try again.')
        await new Promise((resolve) => window.setTimeout(resolve, 10))
      }
      await this.prepare(this.p, ctx)
      if (generation !== this.generation) return
      if (recording && armed.some((t) => t.source === 'mic')) {
        const mic = await Microphone.connect(ctx)
        if (generation !== this.generation) {
          mic.stop(0)
          return
        }
        this.mic = mic
      }
      this.setStart(recording ? 0 : this.beat, this.mic ? 0.12 : 0.035)
      this.state = recording ? 'recording' : 'playing'
      if (recording) {
        this.take = new Take(this.p)
        this.mic?.start(this.zero, projectSeconds(this.p))
        for (const [token, k] of this.held) if (k.off) this.take.noteOn(token, k.id, k.key, k.velocity, 0)
      }
      this.beginTimer()
      this.tick()
    } catch (e) {
      if (generation !== this.generation) return
      this.mic?.stop(0)
      this.clock?.stop()
      this.take = undefined
      this.mic = undefined
      this.state = 'stopped'
      this.notice(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow access to record audio.'
          : e instanceof Error
            ? e.message
            : 'Could not start audio.',
      )
      this.update()
    }
  }
  private pause() {
    if (this.recording) return
    if (this.ctx) this.makeBus()
    this.flashing = []
    this.clock?.stop()
    this.state = 'paused'
    this.update()
  }
  seek = (beat: number) => {
    if (this.locked) return
    const next = clamp(beat, 0, this.p.bars * 4 - 0.001)
    if (this.active) this.setStart(next)
    else {
      this.beat = next
      this.time = next * secondsPerBeat(this.p)
    }
    this.update()
  }
  stop = async () => {
    if (this.state === 'saving') return
    this.generation++
    this.clock?.stop()
    const take = this.take
    const until = clamp((this.ctx?.currentTime || 0) - this.zero, 0, projectSeconds(this.p))
    const audio = this.mic?.stop(until)
    if (this.mic && !audio) this.notice('No microphone signal was captured. The previous take is unchanged.')
    this.mic = undefined
    this.take = undefined
    this.releaseKeys()
    if (this.ctx) this.makeBus()
    this.flashing = []
    this.beat = this.time = 0
    this.state = audio ? 'saving' : 'stopped'
    this.update()
    if (!take) return
    let clip: AudioClip | undefined
    if (audio) {
      try {
        const stored = await storeAudio(this.session, audio, 'Mic take', true)
        clip = stored.clip
        this.buffers.set(clip.asset, stored.buffer)
      } catch (e) {
        this.notice((e as Error).message)
      }
    }
    this.session.edit((p) => take.finish(p, until / secondsPerBeat(take.project), clip))
    this.state = 'stopped'
    this.update()
  }
  private tick = () => {
    const ctx = this.ctx!
    const p = this.p
    const now = ctx.currentTime
    const span = projectSeconds(p)
    const ahead = 0.11
    if (this.active) {
      if (this.tempo !== p.tempo || this.bars !== p.bars) this.setStart(this.beat)
      const elapsed = Math.max(0, now - this.zero)
      const loop = p.loop && !this.recording
      if (elapsed >= span && !loop) {
        void this.stop()
        return
      }
      this.time = elapsed % span
      this.beat = this.time / secondsPerBeat(p)
      const horizon = elapsed + ahead
      this.clock?.schedule(now, this.zero + (loop ? horizon : Math.min(span, horizon)))
      // A tab that was suspended must resume at the current beat, never play a backlog.
      if (elapsed - (this.pass * span + this.through) > 0.3) {
        this.pass = Math.floor(elapsed / span)
        this.through = this.time
        this.initial = true
        this.makeBus()
      }
      for (;;) {
        const start = this.pass * span
        const end = Math.min(span, horizon - start)
        if (end > this.through) {
          schedule(p, this.bus!, this.buffers, this.zero + start, this.through, end, {
            start: this.initial,
            recording: this.recording,
            mixer: this.trackBus,
            onKey: (id, key, time, duration) =>
              this.flashing.push({ id, key, start: time, end: time + duration }),
          })
          this.through = end
          this.initial = false
        }
        if (!loop || end < span) break
        this.pass++
        this.through = 0
      }
    }
    this.playArp(now, now + ahead)
    this.flashing = this.flashing.filter((f) => f.end > now)
    if (!this.active && !this.flashing.length && !this.held.size) {
      window.clearInterval(this.timer)
      this.timer = undefined
    }
    this.update()
  }

  isPressed(id: string, key: number) {
    for (const k of this.held.values()) if (k.id === id && k.key === key) return true
    const now = this.ctx?.currentTime || 0
    return this.flashing.some((f) => f.id === id && f.key === key && f.start <= now && f.end > now)
  }
  previewString(tab: Tab, key: number) {
    const ctx = this.getContext()
    const release = playVoice(this.master!, TAB_PATCH, key, 0.84, this.monitorLevel(tab), ctx.currentTime)
    release(ctx.currentTime + 0.36)
  }
  private monitorLevel(source: Synth | Tab) {
    const solo = hasSolo(this.p)
    let sum = 0,
      linked = false
    for (const m of this.p.modules)
      if (m.kind === 'recorder') {
        for (const t of m.tracks)
          if (t.source === source.id) {
            linked = true
            if (isAudible(t, solo)) sum += t.volume
          }
      }
    return source.volume * (linked ? sum : solo ? 0 : 0.85)
  }
  keyDown = (id: string, token: string, key: number, velocity = 0.85) => {
    const source = findSource(this.p, id)
    if (source?.kind !== 'synth' || this.held.has(token)) return
    const ctx = this.getContext()
    const now = ctx.currentTime
    const note: Key = { id, key, velocity }
    const startArp = source.arp && !this.active && ![...this.held.values()].some((k) => !k.off)
    if (!source.arp) {
      note.off = playVoice(this.master!, source.patch, key, velocity, this.monitorLevel(source), now)
      this.take?.noteOn(token, id, key, velocity, (now - this.zero) / secondsPerBeat(this.p))
    }
    this.held.set(token, note)
    if (startArp) {
      // A USB packet can contain both the press and release before the next
      // timer tick. Sound the first step now and let the clock handle repeats.
      this.arpOrigin = this.arpThrough = now
      this.playArp(now, now + 0.001)
    }
    this.beginTimer()
    this.update()
  }
  keyUp = (token: string) => {
    const k = this.held.get(token)
    if (!k) return
    const now = this.ctx!.currentTime
    k.off?.(now)
    this.take?.noteOff(token, (now - this.zero) / secondsPerBeat(this.p))
    this.held.delete(token)
    this.update()
  }
  releaseKeys = (synth?: string) => {
    this.midi.release(synth)
    for (const [token, note] of this.held) if (!synth || note.id === synth) this.keyUp(token)
  }
  private playArp(now: number, end: number) {
    const beat = secondsPerBeat(this.p)
    const since = Math.max(this.arpThrough, now - 0.03)
    const keys = [...this.held.values()].filter((k) => !k.off).sort((a, b) => a.key - b.key)
    if (!keys.length) {
      this.arpThrough = now
      return
    }
    for (const id of new Set(keys.map((k) => k.id))) {
      const source = findSource(this.p, id)
      if (source?.kind !== 'synth') continue
      const interval = beat / (2 * clockRate(this.p, source))
      const notes = keys.filter((k) => k.id === id)
      const first = Math.max(0, Math.ceil((since - this.arpOrigin) / interval - 0.00001))
      for (let step = first; this.arpOrigin + step * interval < end; step++) {
        const time = this.arpOrigin + step * interval
        if (this.recording && time >= this.zero + projectSeconds(this.p)) continue
        const n = notes[step % notes.length]
        const release = playVoice(
          this.master!,
          source.patch,
          n.key,
          n.velocity,
          this.monitorLevel(source),
          time,
        )
        release(time + interval * 0.7)
        if (this.take) {
          const token = 'arp-' + id + '-' + step
          const at = (time - this.zero) / beat
          this.take.noteOn(token, id, n.key, n.velocity, at)
          this.take.noteOff(token, at + (interval * 0.7) / beat)
        }
      }
    }
    this.arpThrough = end
  }
  preview = (drums: Drums, lane: number) => {
    const ctx = this.getContext()
    playDrum(this.master!, drums.kit, lane, drums.volume, ctx.currentTime)
  }
  connectClock = async (module: string, port: MIDIOutput) => {
    try {
      this.disconnectClock()
      await port.open()
      if (!this.session.project.modules.some((m) => m.id === module)) {
        void port.close()
        return
      }
      this.clock = new MidiClock(module, port, () => {
        this.disconnectClock()
        this.notice('MIDI clock output disconnected')
      })
      if (this.active && !this.draft)
        this.clock.start(this.p.tempo, this.zero, this.beat, this.ctx!.currentTime)
      if (this.clock) this.notice('MIDI clock connected to ' + (port.name || 'output'))
      this.update()
    } catch {
      this.notice('Could not connect to the selected MIDI output.')
    }
  }
  disconnectClock = () => {
    if (!this.clock) return
    this.clock.disconnect()
    this.clock = undefined
    this.update()
  }
  connectMidi = (synth: string, port: MidiDevice | null, channel = 0) => {
    // Unlock audio from the Connect gesture before any hardware events arrive.
    this.getContext()
    this.midi.connect(synth, port, channel)
  }
  requestMidi = async () => {
    if (!window.isSecureContext) return 'Open Patchpad over HTTPS or on localhost to use a MIDI controller.'
    if (!navigator.requestMIDIAccess)
      return 'This browser does not support Web MIDI. Try opening this board in Chrome or Edge.'
    try {
      this.getContext()
      if (!this.midi.watching) return await navigator.requestMIDIAccess()
    } catch (error) {
      if (error instanceof DOMException && ['SecurityError', 'NotAllowedError'].includes(error.name))
        return 'MIDI access was blocked. Allow MIDI for this site in your browser settings, then try again.'
      return 'Could not access MIDI devices. Check your controller and browser permissions, then try again.'
    }
  }

  importAudio = async (file: File, port: Port) => {
    if (this.locked) return
    if (file.size > 80 * 1024 * 1024) {
      this.notice('Choose an audio file smaller than 80 MB.')
      return
    }
    await this.stop()
    this.importing = true
    this.update()
    try {
      const ctx = this.getContext()
      const decoded = await ctx.decodeAudioData(await file.arrayBuffer())
      const { clip, buffer } = await storeAudio(this.session, decoded, file.name)
      this.buffers.set(clip.asset, buffer)
      this.session.edit((p) =>
        mapTracks(p, (t, i, m) =>
          i === port.track && m.id === port.module ? { ...t, source: null, armed: false, clip } : t,
        ),
      )
      if (clip.duration > projectSeconds(this.p))
        this.notice('Only the part inside the loop plays. Increase the bar count to hear more.')
    } catch (e) {
      this.notice(
        e instanceof DOMException ? 'The browser could not read this audio file.' : (e as Error).message,
      )
    } finally {
      this.importing = false
      this.update()
    }
  }
  exportMix = async () => {
    if (this.exporting || this.locked) return
    this.exporting = true
    this.update()
    const p = { ...this.p, click: false }
    try {
      await this.prepare(p, this.getContext())
      const seconds = projectSeconds(p)
      const ctx = new OfflineAudioContext(2, Math.ceil(44100 * seconds), 44100)
      schedule(p, output(ctx), this.buffers, 0, 0, seconds)
      const result = await ctx.startRendering()
      const bytes = encodeWave([result.getChannelData(0), result.getChannelData(1)], 44100)
      download(p.title + '.wav', bytes, 'audio/wav')
      this.notice('WAV mix exported')
    } catch (e) {
      this.notice((e as Error).message)
    } finally {
      this.exporting = false
      this.update()
    }
  }
}
