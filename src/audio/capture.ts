import { MAX_SECONDS, type AudioClip } from '../../shared/model.ts'
import type { Session } from '../session.ts'
import { encodeWave, waveformPeaks, download } from './codec.ts'
import { openInput, stopStream, type AudioPort, type InputMode } from './devices.ts'

const loaded = new WeakSet<AudioContext>()
export class Microphone {
  private stream: MediaStream
  private input: MediaStreamAudioSourceNode
  private processor: AudioWorkletNode
  private rate: number
  private first = Infinity
  private samples?: Float32Array[]
  private count: number
  private closed = false
  error?: string
  onError?: (message: string) => void
  level = 0

  static async connect(ctx: AudioContext, device: AudioPort, mode: InputMode) {
    if (!navigator.mediaDevices?.getUserMedia || !ctx.audioWorklet) {
      throw new Error(
        'Microphone recording needs HTTPS or localhost and a browser with AudioWorklet support.',
      )
    }
    if (!loaded.has(ctx)) {
      await ctx.audioWorklet.addModule(new URL('capture.js', document.baseURI).href)
      loaded.add(ctx)
    }
    const stream = await openInput(device, mode)
    try {
      return new Microphone(ctx, stream, mode)
    } catch (e) {
      stopStream(stream)
      throw e
    }
  }

  private constructor(ctx: AudioContext, stream: MediaStream, mode: InputMode) {
    this.stream = stream
    this.rate = ctx.sampleRate
    this.count = mode === 'stereo' ? 2 : 1
    this.input = ctx.createMediaStreamSource(stream)
    this.processor = new AudioWorkletNode(ctx, 'patchpad-capture', {
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelInterpretation: 'discrete',
      processorOptions: { mode },
    })
    const fail = (message: string) => {
      if (this.closed || this.error) return
      this.error = message
      this.onError?.(message)
    }
    stream.getAudioTracks()[0].onended = () => fail('Audio input disconnected.')
    this.processor.onprocessorerror = () => fail('Audio input stopped working.')
    this.processor.port.onmessage = ({
      data,
    }: MessageEvent<{ at: number; channels: Float32Array[] } | { missing: true }>) => {
      if ('missing' in data) {
        fail('Input 2 is unavailable. Select Mono mix or Input 1 in Audio devices.')
        return
      }
      let peak = 0
      for (const samples of data.channels) for (const value of samples) peak = Math.max(peak, Math.abs(value))
      this.level = Math.max(peak, this.level * 0.96)
      if (!this.samples) return
      const offset = data.at - this.first
      const start = Math.max(0, -offset),
        end = Math.min(data.channels[0].length, this.samples[0].length - offset)
      if (start >= end) return
      for (let i = 0; i < this.count; i++)
        this.samples[i].set(data.channels[i].subarray(start, end), offset + start)
    }
    // The processor intentionally produces silence. Never monitor a microphone back to the speakers.
    this.input.connect(this.processor).connect(ctx.destination)
  }
  start(zero: number, seconds: number) {
    this.first = Math.round(zero * this.rate)
    const size = Math.ceil(Math.min(MAX_SECONDS, seconds) * this.rate)
    this.samples = Array.from({ length: this.count }, () => new Float32Array(size))
  }
  stop(duration: number) {
    if (this.closed) return
    this.closed = true
    this.onError = undefined
    this.stream.getAudioTracks()[0].onended = null
    this.processor.onprocessorerror = null
    this.processor.port.onmessage = null
    this.processor.port.close()
    this.input.disconnect()
    this.processor.disconnect()
    stopStream(this.stream)
    const size = Math.min(this.samples?.[0].length || 0, Math.round(this.rate * duration))
    if (size < 1 || !this.samples || !this.samples.some((ch) => ch.subarray(0, size).some((s) => s !== 0)))
      return
    const buffer = new AudioBuffer({ length: size, numberOfChannels: this.count, sampleRate: this.rate })
    for (let i = 0; i < this.count; i++) buffer.getChannelData(i).set(this.samples[i].subarray(0, size))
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
