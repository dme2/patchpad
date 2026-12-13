import { execFile, execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

// Only a local, explicitly enabled server can expose its own hardware. Keep
// reverse proxies, other sites and arbitrary Host names out of this path.
export function isLocalMidiRequest(req) {
  const { remoteAddress, localAddress, localPort } = req.socket
  const h = req.headers
  return (
    remoteAddress === '127.0.0.1' &&
    localAddress === '127.0.0.1' &&
    ['127.0.0.1:' + localPort, 'localhost:' + localPort].includes(h.host) &&
    !Object.keys(h).some((key) => key === 'forwarded' || key.startsWith('x-forwarded-'))
  )
}

export function createMacMidi(root, host) {
  if (process.platform !== 'darwin' || host !== '127.0.0.1')
    throw new Error('Mac MIDI requires a local Mac server bound to 127.0.0.1.')
  const dir = mkdtempSync(join(tmpdir(), 'patchpad-midi-'))
  const binary = join(dir, 'mac-midi')
  const cleanup = () => {
    try {
      unlinkSync(binary)
    } catch {}
    try {
      rmdirSync(dir)
    } catch {}
  }
  try {
    execFileSync('/usr/bin/clang', [
      '-fobjc-arc',
      '-framework',
      'Foundation',
      '-framework',
      'CoreMIDI',
      '-mmacosx-version-min=12.0',
      '-O2',
      join(root, 'scripts', 'mac-midi.m'),
      '-o',
      binary,
    ])
  } catch {
    cleanup()
    throw new Error('Mac MIDI needs Apple Command Line Tools. Start without --mac-midi for Web MIDI.')
  }
  process.once('exit', cleanup)

  return {
    async list() {
      const { stdout } = await run(binary, [], { timeout: 5000 })
      return JSON.parse(stdout)
    },
    listen(uid, res) {
      const input = spawn(binary, [String(uid)], { stdio: ['pipe', 'pipe', 'ignore'] })
      res.setHeader('Content-Type', 'application/octet-stream')
      const stop = () => {
        if (!input.killed && input.exitCode === null) input.kill()
      }
      res.on('close', stop)
      input.once('error', () => res.destroy())
      input.stdin.on('error', stop)
      input.stdout.on('error', () => res.destroy())
      input.stdout.pipe(res)
    },
  }
}
