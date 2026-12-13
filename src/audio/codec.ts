import { clamp, type MidiNote, type DrumHit } from '../../shared/model.ts'

export function encodeWave(channels: Float32Array[], rate: number) {
  const count = channels.length
  const size = channels[0].length * count * 2
  const bytes = new ArrayBuffer(44 + size)
  const view = new DataView(bytes)
  const text = (offset: number, label: string) => {
    for (let i = 0; i < label.length; i++) view.setUint8(offset + i, label.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + size, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, count, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * count * 2, true)
  view.setUint16(32, count * 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, size, true)
  let pos = 44
  for (let i = 0; i < channels[0].length; i++) {
    for (const channel of channels) {
      const sample = clamp(channel[i], -1, 1)
      view.setInt16(pos, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
      pos += 2
    }
  }
  return bytes
}
export function waveformPeaks(channels: Float32Array[], bins = 1024) {
  const scale = channels[0].length / bins
  const out: number[] = []
  for (let i = 0; i < bins; i++) {
    let peak = 0
    for (let k = Math.floor(i * scale); k < Math.ceil((i + 1) * scale); k++) {
      for (const channel of channels) peak = Math.max(peak, Math.abs(channel[k] || 0))
    }
    out.push(Math.min(1, Math.round(peak * 1000) / 1000))
  }
  return out
}

// Format 0, 480 ticks per quarter. Drum notes follow the GM percussion mapping.
export function encodeMidi(tempo: number, notes: MidiNote[], hits: DrumHit[] = [], endBeat = 0) {
  const events: Array<{ tick: number; message: number[] }> = []
  const add = (start: number, key: number, length: number, velocity: number, channel: number) => {
    const tick = Math.round(start * 480)
    events.push({ tick, message: [0x90 + channel, key, Math.max(1, Math.round(velocity * 127))] })
    events.push({ tick: tick + Math.max(1, Math.round(length * 480)), message: [0x80 + channel, key, 0] })
  }
  for (const n of notes) add(n.at, n.key, n.length, n.velocity, 0)
  for (const h of hits) add(h.at, [36, 38, 42, 39][h.lane], 0.1, 0.8, 9)
  events.sort((a, b) => a.tick - b.tick || a.message[0] - b.message[0])
  // Preserve written rests when exporting a whole phrase.
  events.push({
    tick: Math.max(events.at(-1)?.tick ?? 0, Math.round(endBeat * 480)),
    message: [0xff, 0x2f, 0],
  })
  const duration = Math.round(60_000_000 / tempo)
  const track = [0, 0xff, 0x51, 3, duration >> 16, (duration >> 8) & 255, duration & 255]
  let last = 0
  for (const e of events) {
    let delta = e.tick - last
    const digits = [delta & 127]
    while ((delta >>= 7) > 0) digits.unshift((delta & 127) | 128)
    track.push(...digits, ...e.message)
    last = e.tick
  }
  const n = track.length
  return new Uint8Array([
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    0,
    0,
    1,
    1,
    224,
    77,
    84,
    114,
    107,
    n >>> 24,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
    ...track,
  ])
}

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name.replace(/[\\/:*?"<>|]/g, '-')
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
