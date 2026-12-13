// Available only on an explicitly enabled, local Patchpad server. No devices
// are requested until the user opens MIDI In or selects the Mac MIDI tab.
export type MacPort = { id: string; uid: number; name: string; local: true }

export function macMidiKey() {
  return document.querySelector<HTMLMetaElement>('meta[name="patchpad-mac-midi"]')?.content
}

async function request(signal: AbortSignal, uid?: number) {
  const key = macMidiKey()
  if (!key) throw new Error('Mac MIDI is unavailable.')
  const res = await fetch('api/mac-midi', {
    method: 'POST',
    mode: 'same-origin',
    referrerPolicy: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Patchpad-Midi': key },
    body: JSON.stringify({ uid }),
    signal,
  })
  if (!res.ok) throw new Error('Mac MIDI is unavailable.')
  return res
}

export async function macSources(signal: AbortSignal): Promise<MacPort[]> {
  const devices: Pick<MacPort, 'uid' | 'name'>[] = await (await request(signal)).json()
  return devices.map(({ uid, name }) => ({ id: 'mac:' + uid, uid, name, local: true }))
}

export async function readMacPort(
  port: MacPort,
  signal: AbortSignal,
  onState: (connected: boolean) => void,
  onMessage: (data: Uint8Array) => void,
) {
  const stream = (await request(signal, port.uid)).body
  if (!stream) throw new Error('Empty Mac MIDI stream.')
  const reader = stream.getReader()
  // A network chunk may split one message or contain several of them.
  const frame = new Uint8Array(3)
  let used = 0
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read()
      if (done) break
      for (const byte of value) {
        frame[used++] = byte
        if (used < 3) continue
        used = 0
        if (frame[0] === 2) throw new Error('Could not open this Mac input.')
        if (frame[0] < 2) onState(frame[0] === 1)
        else onMessage(frame)
      }
    }
  } finally {
    reader.releaseLock()
  }
}
