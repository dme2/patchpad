import { MAX_SECONDS, type AudioClip } from '../../shared/model.ts'
import type { Session } from '../session.ts'
import { encodeWave, waveformPeaks, download } from './codec.ts'

const loaded = new WeakSet<AudioContext>()
export class Microphone {
  private stream: MediaStream
  private input: MediaStreamAudioSourceNode
  private processor: AudioWorkletNode
  private rate: number
  private first = Infinity
  private samples?: Float32Array
  level = 0

  static async connect(ctx: AudioContext) {
    if (!navigator.mediaDevices?.getUserMedia || !ctx.audioWorklet) {
      throw new Error(
        'Microphone recording needs HTTPS or localhost and a browser with AudioWorklet support.',
      )
    }
    if (!loaded.has(ctx)) {
      await ctx.audioWorklet.addModule(new URL('capture.js', document.baseURI).href)
      loaded.add(ctx)
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
    try {
      return new Microphone(ctx, stream)
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop())
      throw e
    }
  }

  private constructor(ctx: AudioContext, stream: MediaStream) {
    this.stream = stream
    this.rate = ctx.sampleRate
    this.input = ctx.createMediaStreamSource(stream)
    this.processor = new AudioWorkletNode(ctx, 'patchpad-capture', {
      numberOfOutputs: 1,
      outputChannelCount: [1],
    })
    this.processor.port.onmessage = ({ data }: MessageEvent<{ at: number; samples: Float32Array }>) => {
      if (!this.samples) return
      const offset = data.at - this.first
      const start = Math.max(0, -offset),
        end = Math.min(data.samples.length, this.samples.length - offset)
      if (start >= end) return
      this.samples.set(data.samples.subarray(start, end), offset + start)
      let peak = 0
      for (const value of data.samples) peak = Math.max(peak, Math.abs(value))
      this.level = Math.max(peak, this.level * 0.96)
    }
    // The processor intentionally produces silence. Never monitor a microphone back to the speakers.
    this.input.connect(this.processor).connect(ctx.destination)
  }
  start(zero: number, seconds: number) {
    this.first = Math.round(zero * this.rate)
    this.samples = new Float32Array(Math.ceil(Math.min(MAX_SECONDS, seconds) * this.rate))
  }
  stop(duration: number) {
    this.processor.port.close()
    this.input.disconnect()
    this.processor.disconnect()
    this.stream.getTracks().forEach((t) => t.stop())
    const size = Math.min(this.samples?.length || 0, Math.round(this.rate * duration))
    if (size < 1 || !this.samples || !this.samples.subarray(0, size).some((s) => s !== 0)) return
    const buffer = new AudioBuffer({ length: size, numberOfChannels: 1, sampleRate: this.rate })
    buffer.getChannelData(0).set(this.samples.subarray(0, size))
    return buffer
  }
}

export async function storeAudio(session: Session, source: AudioBuffer, title: string, rescue = false) {
  let buffer = source
  if (source.duration > MAX_SECONDS) throw new Error('Audio files must be 3 minutes or shorter.')
  if (source.sampleRate > 48000 || source.numberOfChannels > 2) {
    const ctx = new OfflineAudioContext(
      Math.min(2, source.numberOfChannels),
      Math.round(48000 * source.duration),
      48000,
    )
    const input = ctx.createBufferSource()
    input.buffer = source
    input.connect(ctx.destination)
    input.start()
    buffer = await ctx.startRendering()
  }
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
  const bytes = encodeWave(channels, buffer.sampleRate)
  try {
    const { asset } = await session.upload(bytes)
    const clip: AudioClip = {
      kind: 'audio',
      asset,
      title: title.slice(0, 100),
      peaks: waveformPeaks(channels),
      duration: buffer.duration,
    }
    return { clip, buffer }
  } catch (error) {
    if (!rescue) throw error
    download(title + '.wav', bytes, 'audio/wav')
    throw new Error('Upload failed. Your microphone take was downloaded as a WAV file.')
  }
}
