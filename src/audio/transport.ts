import { allAudio, type Project } from '../../shared/model.ts'
import type { MidiClock } from './midiClock'
import { metronome, projectSeconds, schedule, secondsPerBeat } from './sound.ts'

export const beatsPerBar = 4
export const lookahead = 0.11
type Flash = { id: string; key: number; start: number; end: number }

// The board and each independently playing cable group have their own
// playhead, lookahead queue and gain bus, all timed by the same audio clock.
export class Transport {
  beat = 0
  time = 0
  zero = 0
  tempo = 0
  private through = 0
  private pass = 0
  private initial = true
  private bars = 0
  private master!: AudioNode
  private bus?: GainNode
  private mixer = new Map<string, GainNode>()
  private flashing: Flash[] = []
  private clock?: MidiClock

  currentBeat() {
    const elapsed = Math.max(0, this.master.context.currentTime - this.zero)
    return ((elapsed * this.tempo) / 60) % (this.bars * beatsPerBar)
  }
  isPressed(id: string, key: number, now: number) {
    return this.flashing.some((f) => f.id === id && f.key === key && f.start <= now && f.end > now)
  }
  private fade() {
    const old = this.bus
    if (old) {
      old.gain.setTargetAtTime(0, old.context.currentTime, 0.005)
      setTimeout(() => old.disconnect(), 60)
      this.bus = undefined
    }
    this.mixer.clear()
    this.flashing = []
  }
  stop() {
    this.fade()
    this.clock?.stop()
    this.clock = undefined
  }
  private makeBus() {
    this.fade()
    this.bus = this.master.context.createGain()
    this.bus.connect(this.master)
  }
  private trackBus = (id: string, volume: number) => {
    let node = this.mixer.get(id)
    if (!node) {
      node = this.master.context.createGain()
      node.gain.value = volume
      node.connect(this.bus!)
      this.mixer.set(id, node)
    }
    if (node.gain.value !== volume) node.gain.setTargetAtTime(volume, this.master.context.currentTime, 0.006)
    return node
  }

  start(p: Project, master: AudioNode, startBeat: number, lead = 0.035, countIn = false) {
    this.clock?.stop()
    this.master = master
    this.makeBus()
    this.tempo = p.tempo
    this.bars = p.bars
    this.beat = startBeat >= this.bars * 4 ? 0 : startBeat
    const beat = secondsPerBeat(p)
    this.time = this.beat * beat
    this.through = this.time
    this.pass = 0
    this.initial = true
    this.zero = master.context.currentTime + lead - this.time
    if (countIn) {
      // The input worklet, playback and MIDI all use the same future downbeat.
      for (let i = 0; i < beatsPerBar; i++) metronome(this.bus!, this.zero + i * beat, i === 0)
      this.zero += beatsPerBar * beat
    }
  }
  private extendPass(p: Project, now: number, buffers: Map<string, AudioBuffer>) {
    // Anchor the longer pass to the downbeat the player already heard.
    // Keep the note queue and the external clock on their existing grid.
    const oldSpan = this.bars * beatsPerBar * secondsPerBeat(p)
    const completed = Math.floor(Math.max(0, now - this.zero) / oldSpan)
    this.zero += completed * oldSpan
    this.bars = p.bars
    // Retire a wrap already queued by lookahead, or a long audio source
    // that was scheduled to cut off at the former end of the loop.
    if (
      this.pass !== completed ||
      [...allAudio(p)].some((id) => (buffers.get(id)?.duration ?? 0) > oldSpan)
    ) {
      this.makeBus()
      this.through = Math.max(0, now - this.zero)
      this.initial = true
    }
    this.pass = 0
  }

  // Return false at the end of a non-looping pass. The owner is responsible
  // for stopping just this transport or finalizing the current recording.
  tick(
    p: Project,
    now: number,
    buffers: Map<string, AudioBuffer>,
    clock?: MidiClock,
    recording = false,
    counting = false,
  ) {
    if (this.clock !== clock) {
      this.clock?.stop()
      this.clock = clock
    }
    const span = projectSeconds(p)
    if (this.tempo !== p.tempo || this.bars > p.bars) this.start(p, this.master, this.beat)
    else if (this.bars < p.bars) this.extendPass(p, now, buffers)
    const elapsed = Math.max(0, now - this.zero)
    const loop = p.loop && !recording
    if (elapsed >= span && !loop) return false
    const startBeat = this.beat
    this.time = elapsed % span
    this.beat = this.time / secondsPerBeat(p)
    // Look ahead from real audio time, including the last fraction of the
    // count-in, without advancing the project playhead before the downbeat.
    const horizon = now - this.zero + lookahead
    // Only queue a future MIDI Start on ports that can cancel it on Stop.
    if (this.clock && !this.clock.running && horizon > 0 && (!counting || 'clear' in this.clock.port))
      this.clock.start(this.tempo, this.zero, startBeat, now)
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
        schedule(p, this.bus!, buffers, this.zero + start, this.through, end, {
          start: this.initial,
          recording,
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
    this.flashing = this.flashing.filter((f) => f.end > now)
    return true
  }
}
