import { readMacPort, type MacPort } from './macMidi.ts'

// Hardware routing belongs to this page, independent of saved project data.
// A port can feed multiple synths. Each synth can filter by MIDI channel.
export type MidiDevice = MIDIInput | MacPort
type MidiRoute = { port: string | null; name: string; channel: number; mac?: MacPort; since: number }
type Strike = { key: number; velocity: number; channel: number; sequence: number }
const recentLimit = 6
type Input = {
  port: MidiDevice
  state: 'opening' | 'connected' | 'waiting' | 'failed'
  close: () => void
  recent: Strike[]
}
type Voice = {
  synth: string
  port: string
  channel: number
  key: number
  velocity: number
  sustained: boolean
}
type NoteOn = (synth: string, token: string, key: number, velocity: number) => void
type NoteOff = (token: string) => void

export const unnamed = (port: MidiDevice) =>
  !port.name?.trim() || /^unknown(?: (?:input )?port)?$/i.test(port.name.trim())
const portLabel = (port: MidiDevice) => {
  if ('local' in port) return port.name
  if (!unnamed(port)) return port.name!.trim()
  const maker = port.manufacturer?.trim()
  return maker && !/^unknown/i.test(maker) ? maker : undefined
}

export function inputName(port: MidiDevice, devices: MidiDevice[]) {
  const label = portLabel(port)
  if (!label) return 'MIDI input ' + (devices.indexOf(port) + 1)
  const matches = devices.filter((p) => portLabel(p) === label)
  return matches.length > 1 ? label + ' (' + (matches.indexOf(port) + 1) + ')' : label
}

export class MidiInputs {
  private access?: MIDIAccess
  private routes = new Map<string, MidiRoute>()
  private monitor?: MidiRoute
  private inputs = new Map<string, Input>()
  private voices = new Map<string, Voice>()
  private pedals = new Map<string, Set<number>>()
  private listeners = new Set<() => void>()
  private revision = 0
  private sequence = 0
  private down: NoteOn
  private up: NoteOff

  constructor(down: NoteOn, up: NoteOff) {
    this.down = down
    this.up = up
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.revision
  private changed() {
    this.revision++
    for (const fn of this.listeners) fn()
  }
  get devices() {
    return [...(this.access?.inputs.values() ?? [])].filter((p) => p.state !== 'disconnected')
  }
  get targets() {
    return this.routes.keys()
  }
  route(synth: string) {
    return this.routes.get(synth)
  }
  notes(synth: string) {
    return [...this.voices.values()].filter((note) => note.synth === synth)
  }
  private selected(route: MidiRoute) {
    // All inputs refers to Web MIDI. Never double a key through both paths.
    return [...this.inputs.values()].filter(({ port }) =>
      route.port === null ? !('local' in port) : port.id === route.port,
    )
  }
  // Inspect notes before channel filtering, including fast taps in one packet.
  // A sequence number preserves ordering even with coarse browser timestamps.
  recentNotes(synth?: string) {
    const route = synth ? this.route(synth) : this.monitor
    if (!route) return []
    return this.selected(route)
      .flatMap((input) => input.recent)
      .filter((note) => note.sequence > route.since)
      .sort((a, b) => a.sequence - b.sequence)
      .slice(-recentLimit)
  }
  clearRecent(synth?: string) {
    // Reset just this view. Other synths may be playing the same device.
    const route = synth ? this.route(synth) : this.monitor
    if (!route) return
    route.since = this.sequence
    this.changed()
  }
  status(synth?: string) {
    const route = synth ? this.route(synth) : this.monitor
    if (!route) return 'off'
    const states = this.selected(route).map(({ state }) => state)
    if (states.includes('connected')) return 'connected'
    if (states.includes('opening')) return 'opening'
    return states.includes('failed') ? 'failed' : 'waiting'
  }
  watch(access: MIDIAccess) {
    if (this.access && this.access !== access) this.access.onstatechange = null
    this.access = access
    access.onstatechange = this.sync
    this.sync()
  }
  get watching() {
    return !!this.access
  }
  stopWatchingIfIdle() {
    if (!this.access || [...this.routes.values()].some((r) => !r.mac)) return
    this.access.onstatechange = null
    this.access = undefined
  }
  private prepare(port: MidiDevice | null, channel: number): MidiRoute {
    const mac = port && 'local' in port ? port : undefined
    const name = mac?.name ?? (port ? inputName(port, this.devices) : 'All inputs')
    for (const [id, input] of this.inputs)
      if (input.state === 'failed' && (!port ? !('local' in input.port) : port.id === id)) {
        this.inputs.delete(id)
        input.close()
      }
    return { port: port?.id ?? null, name, channel, mac, since: this.sequence }
  }
  // The picker can test a port without playing or recording anything.
  testInput(port: MidiDevice | null) {
    const route = this.prepare(port, 0)
    this.monitor = route
    this.sync()
    return () => {
      if (this.monitor !== route) return
      this.monitor = undefined
      this.sync()
    }
  }
  connect(synth: string, port: MidiDevice | null, channel = 0) {
    if (!Number.isInteger(channel) || channel < 0 || channel > 16) return
    this.release(synth)
    this.routes.set(synth, this.prepare(port, channel))
    this.sync()
  }
  disconnect(synth: string) {
    this.release(synth)
    this.routes.delete(synth)
    this.sync()
    this.stopWatchingIfIdle()
  }
  // Port open/close events can fire statechange too. Only replace handlers
  // for devices that were added, removed or replaced by the browser.
  private sync = () => {
    const assigned = [...this.routes.values()]
    if (this.monitor) assigned.push(this.monitor)
    const routes = assigned.filter((r) => !r.mac)
    const devices = this.devices
    // A second identical keyboard can change the labels in the picker. Keep
    // the assigned port ID fixed and retain its last label while offline.
    for (const route of routes) {
      const port = devices.find((p) => p.id === route.port)
      if (port) route.name = inputName(port, devices)
    }
    const wanted = new Map<string, MidiDevice>(
      devices.filter((p) => routes.some((r) => r.port === null || r.port === p.id)).map((p) => [p.id, p]),
    )
    for (const { mac } of assigned) if (mac) wanted.set(mac.id, mac)
    for (const [id, input] of this.inputs) {
      if (wanted.get(id) === input.port || ('local' in input.port && wanted.has(id))) continue
      this.inputs.delete(id)
      this.releasePort(id)
      input.close()
    }
    for (const port of wanted.values()) {
      if (!this.inputs.has(port.id)) void this.listen(port)
    }
    this.changed()
  }
  private releasePort(id: string) {
    this.pedals.delete(id)
    this.endWhere((note) => note.port === id)
  }
  private async listen(port: MidiDevice) {
    const controller = new AbortController()
    const input: Input = {
      port,
      state: 'opening',
      recent: [],
      close: () => {
        if (controller.signal.aborted) return
        clearTimeout(timer)
        controller.abort()
        if (!('local' in port)) {
          port.onmidimessage = null
          void port.close?.().catch(() => {})
        }
      },
    }
    this.inputs.set(port.id, input)
    const active = () => this.inputs.get(port.id) === input && !controller.signal.aborted
    const failed = () => {
      if (!active()) return
      input.state = 'failed'
      this.releasePort(port.id)
      input.close()
      this.changed()
    }
    const timer = setTimeout(failed, 6500)
    const setConnected = (online: boolean) => {
      clearTimeout(timer)
      if (!active()) return
      input.state = online ? 'connected' : 'waiting'
      if (!online) {
        this.releasePort(port.id)
        input.recent = []
      }
      this.changed()
    }
    const receive = (data: Uint8Array) => {
      if (active() && input.state === 'connected') this.message(input, data)
    }
    try {
      if ('local' in port) {
        await readMacPort(port, controller.signal, setConnected, receive)
        failed()
        return
      }
      await port.open?.()
      if (!active()) return
      port.onmidimessage = (event) => {
        if (event.data) receive(event.data)
      }
      setConnected(true)
    } catch {
      failed()
    } finally {
      clearTimeout(timer)
    }
  }
  private end(token: string) {
    if (this.voices.delete(token)) this.up(token)
  }
  private endWhere(matches: (voice: Voice) => boolean) {
    for (const [token, voice] of this.voices) if (matches(voice)) this.end(token)
  }
  release(synth?: string) {
    if (!synth) this.pedals.clear()
    this.endWhere((note) => !synth || note.synth === synth)
    this.changed()
  }
  private message(input: Input, data: Uint8Array) {
    const port = input.port.id
    // Ignore clock pulses, unrelated controller changes and incomplete messages.
    if (data.length !== 3) return
    const [status, key, value] = data
    const command = status & 0xf0
    const channel = (status & 15) + 1
    if (key > 127 || value > 127) return
    if (command === 0xb0) {
      const onChannel = (v: Voice) => v.port === port && v.channel === channel
      if (key === 64 && value >= 64) {
        const pedals = this.pedals.get(port) ?? new Set<number>()
        pedals.add(channel)
        this.pedals.set(port, pedals)
      } else if (key === 64 || key === 121) {
        this.pedals.get(port)?.delete(channel)
        this.endWhere((v) => onChannel(v) && v.sustained)
      } else if (key === 120 || key >= 123) {
        this.pedals.get(port)?.delete(channel)
        this.endWhere(onChannel)
      } else return
    } else if (command === 0x80 || command === 0x90) {
      if (command === 0x90 && value > 0) {
        input.recent.push({ key, velocity: value, channel, sequence: ++this.sequence })
        if (input.recent.length > recentLimit) input.recent.shift()
      }
      for (const [synth, route] of this.routes) {
        if (route.port === null && 'local' in input.port) continue
        if (route.port !== null && route.port !== port) continue
        if (route.channel && route.channel !== channel) continue
        const token = 'midi:' + JSON.stringify([synth, port, channel, key])
        if (command === 0x90 && value > 0) {
          // A second strike can arrive while the pedal holds the first one.
          this.end(token)
          this.voices.set(token, { synth, port, channel, key, velocity: value, sustained: false })
          this.down(synth, token, key, value / 127)
        } else {
          const voice = this.voices.get(token)
          if (voice && this.pedals.get(port)?.has(channel)) voice.sustained = true
          else this.end(token)
        }
      }
    } else return
    this.changed()
  }
}
