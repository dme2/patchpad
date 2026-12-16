import {
  clamp,
  clockRate,
  drumHits,
  findSource,
  playsPattern,
  type Drums,
  type MidiNote,
  type Patch,
  type Project,
  type Tab,
  type Track,
} from '../../shared/model.ts'
import { TAB_PATCH, tabNotes } from '../../shared/tab.ts'

export const secondsPerBeat = (p: Project) => 60 / p.tempo
export const projectSeconds = (p: Project) => p.bars * 4 * secondsPerBeat(p)
export const pitchHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
export type Release = (when: number) => void

const strings = new WeakMap<BaseAudioContext, PeriodicWave>()
// Pick position shapes the harmonics. The upper partials fade more quickly
// than the fundamental, and a new attack on a string damps its last note.
function playPluck(bus: AudioNode, key: number, level: number, at: number): Release {
  const ctx = bus.context
  let wave = strings.get(ctx)
  if (!wave) {
    const partials = new Float32Array(48)
    for (let i = 1; i < partials.length; i++)
      partials[i] = (Math.sin(Math.PI * i * 0.22) * Math.sin(Math.PI * i * 0.68)) / i ** 1.18
    wave = ctx.createPeriodicWave(new Float32Array(partials.length), partials)
    strings.set(ctx, wave)
  }
  const pitch = Math.min(pitchHz(key), ctx.sampleRate * 0.48)
  const string = ctx.createOscillator()
  string.setPeriodicWave(wave)
  string.frequency.value = pitch
  const tone = ctx.createBiquadFilter()
  tone.type = 'lowpass'
  tone.Q.value = 0.35
  tone.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.48, 1200 + 18 * pitch), at)
  tone.frequency.setTargetAtTime(Math.min(ctx.sampleRate * 0.48, 110 + 3.2 * pitch), at + 0.008, 0.09)
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0, at)
  amp.gain.linearRampToValueAtTime(level * 0.37, at + 0.003)
  amp.gain.setTargetAtTime(0, at + 0.003, 0.52)
  string.connect(tone).connect(amp).connect(bus)
  string.start(at)
  return (when) => {
    const stop = Math.max(when, at + 0.012)
    amp.gain.setTargetAtTime(0, stop, 0.009)
    string.stop(stop + 0.07)
  }
}

// The live keyboard and sequencer use the same envelope and oscillator bank.
export function playVoice(
  bus: AudioNode,
  patch: Patch,
  key: number,
  velocity: number,
  volume: number,
  at: number,
): Release {
  if (patch.pluck) return playPluck(bus, key, velocity * volume, at)
  const ctx = bus.context
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = 120 * 2 ** (patch.cutoff * 7)
  filter.Q.value = 1.3
  const envelope = ctx.createGain()
  const peak = velocity * volume * (patch.wave === 'sine' ? 0.26 : 0.17)
  const attack = 0.005 + Math.pow(patch.attack, 2.7) * 1.1
  const release = 0.03 + patch.release ** 2 * 2
  envelope.gain.setValueAtTime(0, at)
  envelope.gain.linearRampToValueAtTime(peak, at + attack)
  envelope.gain.setTargetAtTime(peak * 0.68, at + attack, 0.25)
  filter.connect(envelope).connect(bus)
  const oscillators = [1, patch.wave === 'sine' ? 2.002 : 1.005].map((ratio, i) => {
    const osc = ctx.createOscillator()
    osc.type = patch.wave
    osc.frequency.value = Math.min(pitchHz(key) * ratio, ctx.sampleRate / 2 - 1)
    const amp = ctx.createGain()
    amp.gain.value = i === 0 ? 1 : patch.wave === 'sine' ? 0.18 : 0.34
    osc.connect(amp).connect(filter)
    osc.start(at)
    return osc
  })
  return (when) => {
    const time = Math.max(at + 0.018, when)
    const elapsed = time - at
    const level =
      peak * (elapsed < attack ? elapsed / attack : 0.68 + 0.32 * Math.exp(-(elapsed - attack) / 0.25))
    envelope.gain.cancelScheduledValues(time)
    envelope.gain.linearRampToValueAtTime(Math.max(0.00001, level), time)
    envelope.gain.setTargetAtTime(0, time, release / 4.5)
    for (const osc of oscillators) osc.stop(time + release * 1.6)
  }
}

type Kit = Drums['kit']
const samples = new Map<string, Float32Array>()
const sampleRate = 44100
// Deterministic drums. Waveform previews use the same generated samples as playback.
function drumSample(kit: Kit, lane: number) {
  const key = kit + lane
  const existing = samples.get(key)
  if (existing) return existing
  const decay = kit === 'Analog' ? 1.4 : kit === 'Lo-fi' ? 0.78 : 1
  const pitch = kit === 'Analog' ? 0.85 : kit === 'Lo-fi' ? 0.93 : 1
  const data = new Float32Array(Math.ceil(sampleRate * [0.52, 0.32, 0.15, 0.32][lane] * decay))
  const tau = 2 * Math.PI
  let seed = 61283 + lane,
    previous = 0,
    smooth = 0
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate
    const s = t / decay
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const noise = seed / 2147483648 - 1
    const high = (noise - previous) * 0.5
    previous = noise
    let out = 0
    if (lane === 0) {
      out =
        Math.sin(tau * pitch * (51 * t + 3.3 * (1 - Math.exp(-52 * t)))) * Math.exp(-s * 8.8) +
        noise * 0.22 * Math.exp(-s * 180)
    } else if (lane === 1) {
      out = Math.sin(tau * 186 * t * pitch) * 0.54 * Math.exp(-s * 26) + noise * 0.68 * Math.exp(-s * 14)
    } else if (lane === 2) {
      out =
        (high + 0.14 * Math.sin(tau * 6720 * t * pitch) * Math.sin(tau * 3490 * t)) * 0.48 * Math.exp(-s * 40)
    } else {
      const burst = s < 0.035 ? Math.exp(-(s % 0.011) * 240) : Math.exp(-(s - 0.035) * 18)
      out = (high + noise * 0.3) * burst * 0.48
    }
    smooth += (out - smooth) * 0.69
    if (kit === 'Lo-fi') out = Math.round(smooth * 38) / 38
    data[i] = out * Math.min(1, i / 15, (data.length - i) / 150)
  }
  samples.set(key, data)
  return data
}

export function drumPeaks(
  kit: Kit,
  hits: { at: number; lane: number }[],
  seconds: number,
  tempo: number,
  bins: number,
) {
  const peaks = new Array<number>(bins).fill(0)
  for (const hit of hits) {
    const at = (hit.at * 60) / tempo
    if (at >= seconds) continue
    const data = drumSample(kit, hit.lane)
    for (let i = 0; i < data.length; i += 8) {
      const bin = Math.floor(((at + i / sampleRate) * bins) / seconds)
      if (bin >= bins) break
      peaks[bin] = Math.max(peaks[bin], Math.abs(data[i]))
    }
  }
  return peaks
}

const buffers = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>()
export function playDrum(bus: AudioNode, kit: Kit, lane: number, volume: number, at: number) {
  const ctx = bus.context
  const bank = buffers.get(ctx) || new Map<string, AudioBuffer>()
  buffers.set(ctx, bank)
  let buffer = bank.get(kit + lane)
  if (!buffer) {
    const data = drumSample(kit, lane)
    buffer = ctx.createBuffer(1, data.length, sampleRate)
    buffer.getChannelData(0).set(data)
    bank.set(kit + lane, buffer)
  }
  const src = ctx.createBufferSource()
  src.buffer = buffer
  const gain = ctx.createGain()
  gain.gain.value = volume * 0.82
  src.connect(gain).connect(bus)
  src.start(at)
}

export function metronome(bus: AudioNode, time: number, accent: boolean) {
  const osc = bus.context.createOscillator()
  osc.frequency.value = accent ? 1500 : 1030
  const amp = bus.context.createGain()
  amp.gain.setValueAtTime(0.18, time)
  amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.045)
  osc.connect(amp).connect(bus)
  osc.start(time)
  osc.stop(time + 0.05)
}

export function output(ctx: BaseAudioContext) {
  const limit = ctx.createDynamicsCompressor()
  limit.threshold.value = -9
  limit.ratio.value = 6
  limit.attack.value = 0.003
  limit.release.value = 0.15
  limit.knee.value = 7
  limit.connect(ctx.destination)
  return limit
}

export function isAudible(t: Track, solo: boolean) {
  return !t.mute && (!solo || t.solo)
}
export const hasSolo = (p: Project) =>
  p.modules.some((m) => m.kind === 'recorder' && m.tracks.some((t) => t.solo))

// Live transport schedules short slices. Expand a long pattern only when
// the immutable instrument, project length or clock rate changes.
function cacheSequence<T extends Tab | Drums, Events>(
  expand: (source: T, bars: number, rate: number) => Events,
) {
  const cache = new WeakMap<T, { bars: number; rate: number; events: Events }>()
  return (source: T, project: Project) => {
    const rate = clockRate(project, source)
    const cached = cache.get(source)
    if (cached && cached.bars === project.bars && cached.rate === rate) return cached.events
    const events = expand(source, project.bars, rate)
    cache.set(source, { bars: project.bars, rate, events })
    return events
  }
}
const tabSequence = cacheSequence(tabNotes)
const drumSequence = cacheSequence(drumHits)

// Schedule one half-open time range within a single pass. 'zero' is the audio
// context time at its downbeat, including when playback starts mid-project.
export function schedule(
  p: Project,
  destination: AudioNode,
  audio: Map<string, AudioBuffer>,
  zero: number,
  from: number,
  to: number,
  options: {
    recording?: boolean
    start?: boolean
    mixer?: (id: string, volume: number) => AudioNode
    onKey?: (id: string, key: number, time: number, duration: number) => void
  } = {},
) {
  const beat = secondsPerBeat(p)
  const solo = hasSolo(p)
  const connected = new Set<string>()
  const inside = (at: number) => at >= from && at < to
  const drums = (bus: AudioNode, config: Drums, level: number) => {
    for (const h of drumSequence(config, p)) {
      if (inside(h.at * beat)) playDrum(bus, config.kit, h.lane, level, zero + h.at * beat)
    }
  }
  const melody = (bus: AudioNode, notes: MidiNote[], patch: Patch, level: number, highlight?: string) => {
    for (const n of notes) {
      const start = n.at * beat
      const finish = Math.min(n.at + n.length, p.bars * 4) * beat
      const resuming = options.start && start < from && finish > from
      if (!inside(start) && !resuming) continue
      const time = zero + Math.max(start, from)
      const duration = finish - Math.max(start, from)
      const release = playVoice(bus, patch, n.key, n.velocity, level, time)
      release(time + duration)
      if (highlight) options.onKey?.(highlight, n.key, time, duration)
    }
  }
  for (const m of p.modules)
    if (m.kind === 'recorder') {
      m.tracks.forEach((track, i) => {
        const source = findSource(p, track.source)
        if (source) connected.add(source.id)
        const active = isAudible(track, solo)
        const bus = options.mixer?.(m.id + ':' + i, active ? track.volume : 0) || destination
        if (!active && !options.mixer) return
        const level = options.mixer ? 1 : track.volume
        const clip = track.clip
        const replacing = options.recording && track.armed && track.source
        const live = playsPattern(track, source, !!options.recording)
        if (source?.kind === 'drums' && live) {
          drums(bus, source, level * source.volume)
        } else if (source?.kind === 'tab' && live) {
          melody(bus, tabSequence(source, p), TAB_PATCH, level * source.volume)
        } else if (clip?.kind === 'synth' && (!replacing || source?.kind === 'synth')) {
          const voice = source?.kind === 'synth' ? source : undefined
          const volume = source?.kind === 'tab' ? source.volume : (voice?.volume ?? 0.74)
          melody(bus, clip.notes, voice?.patch ?? clip.patch, level * volume, active ? voice?.id : undefined)
        } else if (clip?.kind === 'drums' && !replacing) {
          for (const h of clip.hits)
            if (inside(h.at * beat))
              playDrum(bus, clip.kit, h.lane, level * (source?.volume ?? 0.71), zero + h.at * beat)
        } else if (clip?.kind === 'audio' && !replacing && (from === 0 || options.start)) {
          const buffer = audio.get(clip.asset)
          if (!buffer || buffer.duration <= from) return
          const src = bus.context.createBufferSource()
          src.buffer = buffer
          const gain = bus.context.createGain()
          gain.gain.value = clamp(level, 0, 1)
          src.connect(gain).connect(bus)
          src.start(zero + from, from, Math.min(p.bars * 4 * beat, buffer.duration) - from)
        }
      })
    }
  for (const m of p.modules)
    if (m.kind === 'drums' && !connected.has(m.id) && !solo) {
      drums(destination, m, m.volume * 0.85)
    } else if (m.kind === 'tab' && !connected.has(m.id) && !solo) {
      melody(destination, tabSequence(m, p), TAB_PATCH, m.volume * 0.85)
    }
  if (p.click)
    for (let i = 0; i < p.bars * 4; i++)
      if (inside(i * beat)) metronome(destination, zero + i * beat, i % 4 === 0)
}
