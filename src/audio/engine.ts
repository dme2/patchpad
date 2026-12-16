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
import { playbackGroups, playbackProject } from '../../shared/wiring.ts'
import { Transport, beatsPerBar, lookahead } from './transport.ts'
import { TAB_PATCH } from '../../shared/tab.ts'
import { storagePrefix, type Session } from '../session.ts'
import { Microphone, storeAudio } from './capture.ts'
import { AudioDevices, type AudioPort } from './devices.ts'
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

type State = 'stopped' | 'loading' | 'playing' | 'paused' | 'counting' | 'recording' | 'saving'
const countInKey = storagePrefix + 'count-in'
type Key = { id: string; key: number; velocity: number; off?: Release }
type LocalPlayback = {
  anchor: string
  members: Set<string>
  project: Project
  player?: Transport
  startBeat: number
}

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
  countIn = false
  countBeat = 0
  private board = new Transport()
  private groups: ReturnType<typeof playbackGroups>
  private locals = new Map<string, LocalPlayback>()
  private cues = new Map<string, number>()
  get beat() {
    return this.board.beat
  }
  get time() {
    return this.board.time
  }
  private get zero() {
    return this.board.zero
  }
  take?: Take
  mic?: Microphone
  notice: (text: string) => void = () => {}
  private ctx?: AudioContext
  private master?: AudioNode
  private buffers = new Map<string, AudioBuffer>()
  private timer?: number
  private listeners = new Set<() => void>()
  private sequence = 0
  private generation = 0
  private held = new Map<string, Key>()
  private arpThrough = 0
  private arpOrigin = 0
  readonly midi: MidiInputs
  readonly devices = new AudioDevices(storagePrefix + 'audio-devices')
  clock?: MidiClock
  importing = false
  exporting = false

  constructor(session: Session) {
    this.session = session
    this.groups = playbackGroups(session.project)
    try {
      this.countIn = localStorage.getItem(countInKey) === 'true'
    } catch {
      // Recording still works when browser storage is unavailable.
    }
    this.midi = new MidiInputs(this.keyDown, this.keyUp)
    window.addEventListener('blur', () => this.releaseKeys())
    window.addEventListener('pagehide', () => {
      void this.stop()
    })
    let audioLayout = audioAssignments(session.project)
    let previous = session.project
    session.subscribe(() => {
      if (previous === session.project) return
      if (previous.modules !== session.project.modules) this.groups = playbackGroups(session.project)
      previous = session.project
      for (const [id, beat] of this.cues) {
        if (!this.groups.has(id)) this.cues.delete(id)
        else if (beat >= previous.bars * beatsPerBar) this.cues.set(id, 0)
      }
      // Buffer sources play for a whole pass. Clearing or undoing an audio
      // clip needs to retire those sources and schedule from the current beat.
      const nextLayout = audioAssignments(session.project)
      const changed = audioLayout !== nextLayout
      audioLayout = nextLayout
      if (changed && this.state === 'playing' && !this.draft) {
        this.pause()
        void this.start(false)
      }
      if (this.locals.size) this.reconcileGroups()
      if (!this.active) {
        this.board.beat = Math.min(this.beat, this.p.bars * 4)
        this.board.time = this.beat * secondsPerBeat(this.p)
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
    return this.state === 'playing' || this.recordActive
  }
  get recordActive() {
    return this.counting || this.recording
  }
  get counting() {
    return this.state === 'counting'
  }
  get recording() {
    return this.state === 'recording'
  }
  get busy() {
    return this.state === 'saving' || this.state === 'loading' || this.importing
  }
  get locked() {
    return this.busy || this.recordActive
  }
  toggleCountIn = () => {
    if (this.locked) return
    this.countIn = !this.countIn
    try {
      localStorage.setItem(countInKey, String(this.countIn))
    } catch {
      // Keep the preference for this page even when storage is blocked.
    }
    this.update()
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
      this.devices.attach(this.ctx, this.master, this.notice)
    }
    if (this.ctx.state !== 'running') void this.ctx.resume()
    return this.ctx
  }
  selectOutput(port: AudioPort) {
    this.getContext()
    return this.devices.setOutput(port)
  }
  openAudioInput() {
    const { input, mode } = this.devices.snapshot()
    return Microphone.connect(this.getContext(), input, mode)
  }
  async testOutput() {
    const ctx = this.getContext()
    await ctx.resume()
    await this.devices.ready()
    // A quiet two-note check through the same master bus as the instruments.
    for (const [i, frequency] of [440, 660].entries()) {
      const at = ctx.currentTime + 0.015 + i * 0.19
      const osc = ctx.createOscillator()
      osc.frequency.value = frequency
      const amp = ctx.createGain()
      amp.gain.setValueAtTime(0, at)
      amp.gain.linearRampToValueAtTime(0.075, at + 0.012)
      amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.31)
      osc.connect(amp).connect(this.master!)
      osc.start(at)
      osc.stop(at + 0.32)
    }
  }
  private async prepare(p: Project, ctx: AudioContext) {
    const required = allAudio(p)
    const inUse = p === this.p ? required : allAudio(this.p)
    for (const key of this.buffers.keys()) if (!inUse.has(key)) this.buffers.delete(key)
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
  private async ready(cancelled: () => boolean) {
    const ctx = this.getContext()
    await ctx.resume()
    await this.devices.ready()
    if (cancelled()) return
    // Some output devices resolve resume() before the first audio block. A
    // take cannot be timed until we observe a running sample clock.
    const first = ctx.currentTime
    const deadline = performance.now() + 4000
    while (ctx.currentTime === first) {
      if (cancelled()) return
      if (performance.now() > deadline)
        throw new Error('Audio did not start. Check your output device and try again.')
      await new Promise((resolve) => window.setTimeout(resolve, 10))
    }
    return ctx
  }
  private setStart(startBeat: number, lead = 0.035, countIn = false) {
    this.board.start(this.p, this.master!, startBeat, lead, countIn)
    this.arpOrigin = this.zero
    this.arpThrough = this.zero + this.time
  }
  private beginTake() {
    this.state = 'recording'
    this.countBeat = 0
    this.take = new Take(this.p)
    for (const [token, k] of this.held) if (k.off) this.take.noteOn(token, k.id, k.key, k.velocity, 0)
  }
  // A key event can cross the downbeat between two scheduler ticks. Check
  // before changing the held keys so only notes spanning beat one carry over.
  private advanceCount(now: number) {
    if (!this.counting) return
    if (now < this.zero) {
      const beatsLeft = Math.ceil(((this.zero - now) * this.board.tempo) / 60)
      this.countBeat = Math.max(0, beatsPerBar - beatsLeft + 1)
      return
    }
    this.beginTake()
    // Catch the first held arp step even if an input event beats the timer or
    // a delayed tick would normally skip it. Never replay a suspended tab.
    if (now - this.zero < lookahead) this.playArp(this.zero, this.zero + 0.001)
  }
  toggle = () => {
    if (this.recordActive) void this.stop()
    else if (this.active) this.pause()
    else void this.start(false)
  }
  record = () => {
    if (this.recordActive) void this.stop()
    else void this.start(true)
  }
  async start(recording: boolean) {
    if (this.locked) return
    const armed = this.p.modules.flatMap((m) =>
      m.kind === 'recorder' ? m.tracks.filter((t) => t.armed && t.source) : [],
    )
    if (recording && !armed.length) {
      this.notice('Connect an instrument or choose a microphone, then arm a track.')
      return
    }
    if (this.active) this.pause()
    this.stopLocals()
    this.cues.clear()
    const generation = ++this.generation
    this.state = 'loading'
    this.update()
    try {
      const ctx = await this.ready(() => generation !== this.generation)
      if (!ctx || generation !== this.generation) return
      await this.prepare(this.p, ctx)
      if (generation !== this.generation) return
      if (recording && armed.some((t) => t.source === 'mic')) {
        const mic = await this.openAudioInput()
        if (generation !== this.generation) {
          mic.stop(0)
          return
        }
        this.mic = mic
        mic.onError = () => {
          if (this.mic === mic) void this.stop()
        }
      }
      const countIn = recording && this.countIn
      this.setStart(recording ? 0 : this.beat, this.mic ? 0.12 : 0.035, countIn)
      if (recording) {
        this.mic?.start(this.zero, projectSeconds(this.p))
        if (countIn) this.state = 'counting'
        else this.beginTake()
      } else this.state = 'playing'
      this.beginTimer()
      this.tick()
    } catch (e) {
      if (generation !== this.generation) return
      this.mic?.stop(0)
      this.board.stop()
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
    if (this.locked) return
    this.board.stop()
    this.state = 'paused'
    this.update()
  }
  seek = (beat: number, id?: string) => {
    if (this.locked) return
    const next = clamp(beat, 0, this.p.bars * beatsPerBar - 0.001)
    const local = id ? this.localFor(id) : undefined
    if (!id) this.cues.clear()
    if (!local) {
      if (this.active) this.setStart(next)
      else {
        // Remember each recorder's cue independently. The last ruler click
        // also sets the start position of the top transport.
        if (id && this.state === 'stopped') {
          for (const member of this.groups.get(id) ?? []) this.cues.delete(member)
          this.cues.set(id, next)
        }
        this.board.beat = next
        this.board.time = next * secondsPerBeat(this.p)
      }
    }
    for (const group of this.locals.values()) {
      if (id && group !== local) continue
      group.startBeat = next % (group.project.bars * beatsPerBar)
      group.player?.start(group.project, this.master!, group.startBeat)
    }
    this.update()
  }
  stop = async () => {
    if (this.state === 'saving') return
    this.generation++
    this.stopLocals()
    this.cues.clear()
    this.board.stop()
    const now = this.ctx?.currentTime || 0
    this.advanceCount(now)
    const take = this.take
    const until = clamp(now - this.zero, 0, projectSeconds(this.p))
    const audio = this.mic?.stop(until)
    if (this.mic?.error)
      this.notice(this.mic.error + (audio ? ' Recording stopped.' : ' The previous take is unchanged.'))
    else if (this.mic && !audio && !this.counting)
      this.notice('No microphone signal was captured. The previous take is unchanged.')
    this.mic = undefined
    this.take = undefined
    this.state = audio ? 'saving' : 'stopped'
    this.releaseKeys()
    this.countBeat = this.board.beat = this.board.time = 0
    this.update()
    if (!take) return
    let clip: AudioClip | undefined
    if (audio) {
      try {
        const title = this.devices.snapshot().input.id ? 'Audio take' : 'Mic take'
        const stored = await storeAudio(this.session, audio, title, true)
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
  private localFor(id: string) {
    for (const group of this.locals.values()) if (group.members.has(id)) return group
  }
  groupFor(id: string): ReadonlySet<string> | undefined {
    return this.groups.get(id)
  }
  moduleState(id: string) {
    if (this.active && !this.counting) return 'playing'
    const group = this.localFor(id)
    return !group ? 'stopped' : group.player ? 'playing' : 'loading'
  }
  beatFor(id: string) {
    const local = this.localFor(id)
    if (local) return local.player?.beat ?? local.startBeat
    if (this.state !== 'stopped') return this.beat
    for (const member of this.groups.get(id) ?? []) {
      const cue = this.cues.get(member)
      if (cue !== undefined) return cue
    }
    return 0
  }
  private dropLocal(group: LocalPlayback) {
    group.player?.stop()
    this.locals.delete(group.anchor)
  }
  private stopLocals() {
    for (const group of this.locals.values()) this.dropLocal(group)
  }
  private runLocal(group: LocalPlayback, lead = 0.035) {
    group.player = new Transport()
    group.player.start(group.project, this.master!, group.startBeat, lead)
    this.beginTimer()
  }
  private async loadLocal(group: LocalPlayback) {
    // A second press, repatch or board transport action can supersede a
    // pending audio load. Never bring a cancelled group back to life.
    const cancelled = () => this.locals.get(group.anchor) !== group
    try {
      const ctx = await this.ready(cancelled)
      if (!ctx || cancelled()) return
      await this.prepare(group.project, ctx)
      if (cancelled()) return
      this.runLocal(group)
      this.tick()
    } catch (e) {
      if (cancelled()) return
      this.dropLocal(group)
      this.notice(e instanceof Error ? e.message : 'Could not start audio.')
      this.update()
    }
  }
  private addLocal(anchor: string, members: Set<string>, beat: number, resume = false) {
    const project = playbackProject(this.p, members)
    const startBeat = beat % (project.bars * beatsPerBar)
    const group: LocalPlayback = { anchor, members, project, startBeat }
    this.locals.set(anchor, group)
    if (resume && [...allAudio(project)].every((key) => this.buffers.has(key))) this.runLocal(group, 0)
    else void this.loadLocal(group)
  }
  private reconcileGroups() {
    const claimed = new Set<Set<string>>()
    // The component that started playback keeps it when a cable is pulled.
    // When two running groups join, keep only the first group's timeline.
    for (const local of this.locals.values()) {
      const members = this.groups.get(local.anchor)
      if (!members || claimed.has(members)) this.dropLocal(local)
      else claimed.add(members)
    }
    for (const local of this.locals.values()) {
      const members = this.groups.get(local.anchor)!
      const next = playbackProject(this.p, members)
      if (
        members.size !== local.members.size ||
        [...members].some((id) => !local.members.has(id)) ||
        audioAssignments(next) !== audioAssignments(local.project)
      ) {
        const beat = local.player?.currentBeat() ?? local.startBeat
        local.player?.stop()
        // Replacing this entry in place preserves the order of play presses.
        this.addLocal(local.anchor, members, beat, !!local.player)
      } else local.project = next
    }
    this.update()
  }
  toggleModule = (id: string) => {
    if (this.locked) return
    const local = this.localFor(id)
    if (local) this.dropLocal(local)
    else {
      const members = this.groups.get(id)
      if (!members) return
      if (this.active) {
        // Stopping a component during board playback leaves the other
        // cable groups running at the current beat.
        const beat = this.board.currentBeat()
        this.board.stop()
        this.state = 'stopped'
        const remaining = new Set(this.groups.values())
        remaining.delete(members)
        for (const m of this.p.modules) {
          if (m.kind === 'note' || m.kind === 'synth') continue
          const group = this.groups.get(m.id)!
          if (remaining.delete(group)) this.addLocal(m.id, group, beat, true)
        }
        this.board.beat = this.board.time = 0
        this.tick()
        return
      }
      const start = this.beatFor(id)
      for (const member of members) this.cues.delete(member)
      if (this.state === 'stopped' && !this.cues.size) this.board.beat = this.board.time = 0
      this.addLocal(id, members, start)
    }
    this.update()
  }
  private tick = () => {
    const now = this.ctx!.currentTime
    this.advanceCount(now)
    if (this.active) {
      const clock = this.draft ? undefined : this.clock
      if (!this.board.tick(this.p, now, this.buffers, clock, this.recordActive, this.counting)) {
        void this.stop()
        return
      }
    }
    // The first running group owns the shared click. A hardware clock follows
    // only the group containing its clock module.
    let click = this.p.click
    for (const group of this.locals.values()) {
      if (!group.player) continue
      const p = group.project
      const clock = this.clock && group.members.has(this.clock.module) ? this.clock : undefined
      if (group.player.tick(p.click === click ? p : { ...p, click }, now, this.buffers, clock)) click = false
      else this.dropLocal(group)
    }
    if (!this.counting) this.playArp(now, now + lookahead)
    if (!this.active && !this.locals.size && !this.held.size) {
      window.clearInterval(this.timer)
      this.timer = undefined
    }
    this.update()
  }

  isPressed(id: string, key: number) {
    for (const k of this.held.values()) if (k.id === id && k.key === key) return true
    const now = this.ctx?.currentTime || 0
    return (this.localFor(id)?.player ?? this.board).isPressed(id, key, now)
  }
  previewString(tab: Tab, key: number) {
    const ctx = this.getContext()
    const release = playVoice(this.master!, TAB_PATCH, key, 0.84, this.monitorLevel(tab), ctx.currentTime)
    release(ctx.currentTime + 0.36)
  }
  private monitorLevel(source: Synth | Tab) {
    const project = this.localFor(source.id)?.project ?? this.p
    const solo = hasSolo(project)
    let sum = 0,
      linked = false
    for (const m of project.modules)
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
    this.advanceCount(now)
    const note: Key = { id, key, velocity }
    const startArp =
      source.arp && !this.active && !this.localFor(id)?.player && ![...this.held.values()].some((k) => !k.off)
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
    this.advanceCount(now)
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
      const origin = this.active ? this.zero : (this.localFor(id)?.player?.zero ?? this.arpOrigin)
      const first = Math.max(0, Math.ceil((since - origin) / interval - 0.00001))
      for (let step = first; origin + step * interval < end; step++) {
        const time = origin + step * interval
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
