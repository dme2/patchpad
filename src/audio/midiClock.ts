// MIDI real-time clock is 24 pulses per quarter note. AudioContext time and
// Web MIDI timestamps have different origins. Rebase each small lookahead
// window on performance.now() to avoid drift over a long session.
const pulses = 24
const START = 0xfa,
  CONTINUE = 0xfb,
  STOP = 0xfc,
  TICK = 0xf8,
  POSITION = 0xf2

export class MidiClock {
  readonly module: string
  readonly port: MIDIOutput
  running = false
  private tick = 0
  private origin = 0
  private period = 0
  private fault: () => void
  constructor(module: string, port: MIDIOutput, fault: () => void) {
    this.module = module
    this.port = port
    this.fault = fault
    port.onstatechange = () => {
      if (port.state === 'disconnected') fault()
    }
  }
  start(tempo: number, zero: number, beat: number, audioNow: number) {
    this.stop()
    this.period = 60 / tempo / pulses
    this.origin = zero
    this.tick = Math.round(beat * pulses)
    const time = performance.now() + Math.max(0, (zero + this.tick * this.period - audioNow) * 1000)
    try {
      if (this.tick > 0) {
        const position = Math.floor(this.tick / 6)
        this.port.send([POSITION, position & 127, (position >> 7) & 127], time)
        this.port.send([CONTINUE], time)
      } else this.port.send([START], time)
      this.running = true
    } catch {
      this.fault()
    }
  }
  schedule(audioNow: number, until: number) {
    if (!this.running) return
    const now = performance.now()
    if (audioNow - (this.origin + this.tick * this.period) > 0.1) {
      this.tick = Math.ceil((audioNow - this.origin) / this.period)
    }
    try {
      while (this.origin + this.tick * this.period < until) {
        const time = this.origin + this.tick * this.period
        this.port.send([TICK], now + Math.max(0, (time - audioNow) * 1000))
        this.tick++
      }
    } catch {
      this.fault()
    }
  }
  stop() {
    if (!this.running) return
    this.running = false
    try {
      const output = this.port as MIDIOutput & { clear?: () => void }
      output.clear?.()
      this.port.send([STOP])
    } catch {
      /* A removed output has already stopped receiving ticks. */
    }
  }
  disconnect() {
    this.port.onstatechange = null
    this.stop()
    void this.port.close().catch(() => {})
  }
}
