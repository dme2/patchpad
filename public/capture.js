// Timestamp microphone blocks on the audio thread so UI work cannot shift a take.
class PatchpadCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0]
    if (channel?.length) {
      const copy = channel.slice()
      this.port.postMessage({ at: currentFrame, samples: copy }, [copy.buffer])
    }
    return true
  }
}
registerProcessor('patchpad-capture', PatchpadCapture)
