// Device IDs are scoped to the browser. Keep them out of projects, clips and exports.
export type AudioPort = { id: string; label: string }
export type InputMode = 'mono' | 'first' | 'second' | 'stereo'
export type AudioSettings = { input: AudioPort; mode: InputMode; output: AudioPort }
export const systemAudio: AudioPort = { id: '', label: 'System default' }
export const modes: Record<InputMode, string> = {
  mono: 'Mono mix',
  first: 'Input 1 (mono)',
  second: 'Input 2 (mono)',
  stereo: 'Inputs 1 + 2 (stereo)',
}

type OutputPicker = MediaDevices & {
  selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo>
}
type RoutableContext = AudioContext & { setSinkId?: (id: string) => Promise<void> }

export function canRouteOutput() {
  return (
    typeof (globalThis.AudioContext?.prototype as RoutableContext | undefined)?.setSinkId === 'function' ||
    (typeof globalThis.HTMLMediaElement?.prototype.setSinkId === 'function' &&
      typeof globalThis.AudioContext?.prototype.createMediaStreamDestination === 'function')
  )
}

export function outputPicker() {
  const devices = navigator.mediaDevices as OutputPicker | undefined
  return devices?.selectAudioOutput?.bind(devices)
}

export function ports(devices: MediaDeviceInfo[], kind: 'audioinput' | 'audiooutput') {
  const list = devices.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default')
  const fallback = kind === 'audioinput' ? 'Audio input ' : 'Audio output '
  return list.map(({ deviceId: id, label }, i) => {
    const same = list.filter((d) => d.label.trim() === label.trim())
    const suffix = same.length > 1 ? ' (' + (same.indexOf(list[i]) + 1) + ')' : ''
    return { id, label: label.trim() ? label.trim() + suffix : fallback + (i + 1) }
  })
}

export function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop()
}

export async function openInput(input: AudioPort, mode: InputMode) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error('Audio input requires a secure connection. Use HTTPS or localhost.')
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(input.id ? { deviceId: { exact: input.id } } : {}),
        // Ask for both sockets when available. A one-channel microphone
        // still works, and the worklet mixes to mono when requested.
        channelCount: { ideal: 2 },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
  } catch (error) {
    const name = (error as DOMException).name
    if (name === 'NotAllowedError' || name === 'SecurityError')
      throw new Error('Allow microphone access in your browser to use an audio input.')
    if (name === 'OverconstrainedError' || name === 'NotFoundError')
      throw new Error('Audio input unavailable. Reconnect it or choose another input in Audio devices.')
    throw new Error('Couldn’t open the audio input. Check the device and its system permissions.')
  }
  const track = stream.getAudioTracks()[0]
  const settings = track?.getSettings?.()
  if (
    !track ||
    track.readyState === 'ended' ||
    (input.id && settings?.deviceId && settings.deviceId !== input.id)
  ) {
    stopStream(stream)
    throw new Error('The selected input is unavailable. Choose another input in Audio devices.')
  }
  if ((mode === 'second' || mode === 'stereo') && settings?.channelCount === 1) {
    stopStream(stream)
    throw new Error('This input supplies one channel. Select Mono mix or Input 1 in Audio devices.')
  }
  return stream
}

export function outputError(error: unknown) {
  const name = (error as DOMException)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Output access was denied. Allow speaker selection in your browser and try again.'
  if (name === 'NotFoundError') return 'Output unavailable. Reconnect it or select another device.'
  return 'Couldn’t switch audio output. Check the device or try System default.'
}

// Prefer the low-latency AudioContext path. Browsers such as Firefox route
// a MediaStream through an audio element instead. Only one path is audible.
export class AudioOutput {
  private bridge?: { element: HTMLAudioElement; node: MediaStreamAudioDestinationNode }
  private ctx: RoutableContext
  private master: AudioNode
  constructor(ctx: RoutableContext, master: AudioNode) {
    this.ctx = ctx
    this.master = master
  }
  async select(id: string) {
    if (this.ctx.setSinkId) {
      await this.ctx.setSinkId(id)
      return
    }
    if (!id) {
      if (!this.bridge) return
      const { element, node } = this.bridge
      this.bridge = undefined
      this.master.disconnect(node)
      element.pause()
      element.srcObject = null
      stopStream(node.stream)
      this.master.connect(this.ctx.destination)
      return
    }
    if (this.bridge) {
      await this.bridge.element.setSinkId(id)
      return
    }
    const element = new Audio()
    await element.setSinkId(id)
    const node = this.ctx.createMediaStreamDestination()
    element.srcObject = node.stream
    element.muted = true
    this.master.connect(node)
    let timer: number | undefined
    try {
      // A stalled device must not leave the transport waiting indefinitely.
      await Promise.race([
        element.play(),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('Audio output did not start.')), 5000)
        }),
      ])
      this.master.disconnect(this.ctx.destination)
      this.bridge = { element, node }
      element.muted = false
    } catch (error) {
      this.master.disconnect(node)
      element.pause()
      element.srcObject = null
      stopStream(node.stream)
      throw error
    } finally {
      window.clearTimeout(timer)
    }
  }
}

function savedPort(value: AudioPort | undefined) {
  return value && typeof value.id === 'string' && value.id && typeof value.label === 'string'
    ? { id: value.id, label: value.label }
    : systemAudio
}

export class AudioDevices {
  private key: string
  private prefs: AudioSettings
  private listeners = new Set<() => void>()
  private route?: AudioOutput
  private pending = Promise.resolve()
  constructor(key: string) {
    this.key = key
    let saved: Partial<AudioSettings> | null = null
    try {
      saved = JSON.parse(localStorage.getItem(key) || 'null')
    } catch {
      // Storage can be disabled in private windows.
    }
    this.prefs = {
      input: savedPort(saved?.input),
      mode: typeof saved?.mode === 'string' && Object.hasOwn(modes, saved.mode) ? saved.mode : 'mono',
      output: canRouteOutput() ? savedPort(saved?.output) : systemAudio,
    }
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.prefs
  private remember(next: Partial<AudioSettings>) {
    this.prefs = { ...this.prefs, ...next }
    try {
      localStorage.setItem(this.key, JSON.stringify(this.prefs))
    } catch {
      // Keep using this page's selections even when storage is unavailable.
    }
    for (const listener of this.listeners) listener()
  }
  setInput(input: AudioPort, mode: InputMode) {
    this.remember({ input, mode })
  }
  // Do not prompt for permissions on page load. Restore output only when
  // the user starts audio. Mute the master during that initial switch.
  attach(ctx: AudioContext, master: AudioNode, notice: (message: string) => void) {
    navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
      const port = this.prefs.output
      if (!port.id) return
      const list = await navigator.mediaDevices.enumerateDevices?.().catch(() => [])
      // Empty or anonymous lists can mean the browser hid the devices.
      // Only switch if other named outputs are visible.
      if (
        !list?.some((d) => d.kind === 'audiooutput' && d.label && d.deviceId) ||
        list.some((d) => d.kind === 'audiooutput' && d.deviceId === port.id)
      )
        return
      await this.ready()
      if (this.prefs.output !== port) return
      try {
        await this.setOutput(systemAudio)
        notice('Audio output disconnected. Using the system output.')
      } catch {
        notice('Audio output disconnected. Choose another output in Audio devices.')
      }
    })
    if (!this.prefs.output.id) {
      this.route = new AudioOutput(ctx, master)
      return
    }
    const gate = ctx.createGain()
    gate.gain.value = 0
    master.disconnect(ctx.destination)
    master.connect(gate).connect(ctx.destination)
    this.route = new AudioOutput(ctx, gate)
    this.pending = this.route
      .select(this.prefs.output.id)
      .catch(() => {
        this.remember({ output: systemAudio })
        notice('Saved output unavailable. Using the system output.')
      })
      .finally(() => {
        gate.gain.value = 1
      })
  }
  ready() {
    return this.pending
  }
  async setOutput(output: AudioPort) {
    const route = this.route
    if (!route) throw new Error('Start audio before switching output.')
    const next = this.pending.then(async () => {
      if (output.id === this.prefs.output.id) return
      await route.select(output.id)
      this.remember({ output })
    })
    this.pending = next.catch(() => {})
    return next
  }
}
