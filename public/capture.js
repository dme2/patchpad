// Timestamp input blocks on the audio thread so UI work cannot shift a take.
class PatchpadCapture extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.mode = options.processorOptions?.mode
  }
  process(inputs) {
    const [first, second] = inputs[0]
    if (!first?.length) return true
    if (!second && (this.mode === 'second' || this.mode === 'stereo')) {
      // Some devices do not supply channelCount in getSettings().
      if (!this.missing) this.port.postMessage({ missing: true })
      this.missing = true
      return true
    }
    const left = (this.mode === 'second' ? second : first).slice()
    // Older tabs may still load this worklet after a server update.
    if (!this.mode) {
      this.port.postMessage({ at: currentFrame, samples: left }, [left.buffer])
      return true
    }
    if (this.mode === 'mono' && second) {
      for (let i = 0; i < left.length; i++) left[i] = (first[i] + second[i]) * 0.5
    }
    const channels = this.mode === 'stereo' ? [left, second.slice()] : [left]
    this.port.postMessage(
      { at: currentFrame, channels },
      channels.map((ch) => ch.buffer),
    )
    return true
  }
}
registerProcessor('patchpad-capture', PatchpadCapture)
