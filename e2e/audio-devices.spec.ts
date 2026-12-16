import { test, expect, type Page } from '@playwright/test'
import type { Project } from '../shared/model'

// Real Web Audio streams with different signals on the two inputs. No actual
// microphone, external interface or system device change is needed by CI.
function installDevices(kind: 'context' | 'element' | 'system') {
  const hardware = {
    allowed: false,
    plugged: true,
    denied: false,
    wrongInput: false,
    rejectOutput: false,
    slow: false,
    next: () => {},
    stream: null as MediaStream | null,
    audio: null as HTMLMediaElement | null,
    sinks: [] as string[],
    requests: [] as MediaTrackConstraints[],
    tracks: [] as MediaStreamTrack[],
    gains: [] as GainNode[],
    pick: 0,
    master: null as DynamicsCompressorNode | null,
    context: null as AudioContext | null,
  }
  Object.assign(window, { hardware })
  const media = new EventTarget()
  const override = (obj: object, name: string, value: unknown) =>
    Object.defineProperty(obj, name, { configurable: true, value })
  override(navigator, 'mediaDevices', media)
  const inputs = [
    { kind: 'audioinput', deviceId: 'default', label: 'Default · Built-in' },
    { kind: 'audioinput', deviceId: 'built-in', label: 'MacBook Air Microphone' },
    { kind: 'audiooutput', deviceId: 'speakers', label: 'MacBook Air Speakers' },
  ]
  const usb = [
    { kind: 'audioinput', deviceId: 'focus-in', label: 'Focusrite Scarlett 2i2 USB' },
    { kind: 'audiooutput', deviceId: 'focus-out', label: 'Focusrite Scarlett 2i2 USB' },
  ]
  override(media, 'enumerateDevices', async () =>
    hardware.allowed
      ? [...inputs, ...(hardware.plugged ? usb : [])]
      : [{ kind: 'audioinput', deviceId: '', label: '' }],
  )
  override(media, 'getUserMedia', async ({ audio }: { audio: MediaTrackConstraints }) => {
    hardware.requests.push(audio)
    if (hardware.denied) throw new DOMException('Denied', 'NotAllowedError')
    if (hardware.slow) await new Promise<void>((resolve) => (hardware.next = resolve))
    const requested = (audio.deviceId as ConstrainDOMStringParameters)?.exact || 'built-in'
    if (requested === 'focus-in' && !hardware.plugged)
      throw new DOMException('Offline', 'OverconstrainedError')
    hardware.allowed = true
    const id = hardware.wrongInput ? 'built-in' : requested
    const ctx = new AudioContext()
    await ctx.resume()
    const dest = ctx.createMediaStreamDestination()
    const merger = ctx.createChannelMerger(2)
    hardware.gains = []
    for (const [i, level] of [0.09, 0.43].entries()) {
      const tone = ctx.createOscillator()
      tone.frequency.value = i ? 880 : 220
      const gain = ctx.createGain()
      gain.gain.value = level
      hardware.gains.push(gain)
      tone.connect(gain).connect(merger, 0, i)
      tone.start()
    }
    merger.connect(dest)
    const track = dest.stream.getAudioTracks()[0]
    override(track, 'getSettings', () => ({ deviceId: id, channelCount: id === 'built-in' ? 1 : 2 }))
    const stop = track.stop.bind(track)
    override(track, 'stop', () => {
      stop()
      void ctx.close()
    })
    hardware.tracks.push(track)
    return dest.stream
  })
  const original = AudioContext.prototype.createDynamicsCompressor
  AudioContext.prototype.createDynamicsCompressor = function () {
    const master = original.call(this)
    hardware.master = master
    return master
  }
  const select = async (id: string) => {
    hardware.sinks.push(id)
    if (hardware.rejectOutput) throw new DOMException('Denied', 'NotAllowedError')
    if (id === 'focus-out' && !hardware.plugged) throw new DOMException('Missing', 'NotFoundError')
  }
  override(
    AudioContext.prototype,
    'setSinkId',
    kind === 'context'
      ? function (this: AudioContext, id: string) {
          hardware.context = this
          return select(id)
        }
      : undefined,
  )
  override(
    media,
    'selectAudioOutput',
    kind === 'element'
      ? async () => {
          hardware.pick++
          if (hardware.rejectOutput) throw new DOMException('Dismissed', 'NotAllowedError')
          return usb[1]
        }
      : undefined,
  )
  override(
    HTMLMediaElement.prototype,
    'setSinkId',
    kind === 'element'
      ? function (this: HTMLMediaElement, id: string) {
          hardware.audio = this
          return select(id)
        }
      : undefined,
  )
  if (kind === 'element') {
    const play = HTMLMediaElement.prototype.play
    override(HTMLMediaElement.prototype, 'play', function (this: HTMLMediaElement) {
      if (this.srcObject instanceof MediaStream) hardware.stream = this.srcObject
      return play.call(this)
    })
  }
  return hardware
}
declare global {
  interface Window {
    hardware: ReturnType<typeof installDevices>
  }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const click = (page: Page, name: string) => button(page, name).click({ timeout: 4500 })
const input = (page: Page) => page.getByRole('combobox', { name: 'Audio input', exact: true })
const output = (page: Page) => page.getByRole('combobox', { name: 'Audio output', exact: true })
const channels = (page: Page) => page.getByRole('combobox', { name: 'Input channels' })
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Audio devices' })
const live = (page: Page) =>
  page.evaluate(() => window.hardware.tracks.filter((t) => t.readyState === 'live').length)

async function setup(page: Page, kind: 'context' | 'element' | 'system' = 'context') {
  await page.addInitScript(installDevices, kind)
  await page.goto('/')
  await expect(button(page, 'Audio devices')).toBeVisible()
}
const faults = new Map<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  faults.set(page, errors)
  page.on('pageerror', (e) => errors.push(e.message))
})
test.afterEach(async ({ page }) => {
  expect(faults.get(page)).toEqual([])
  faults.delete(page)
})

test('reveals interfaces on request, tests a chosen input silently, remembers choices locally and restores system defaults', async ({
  page,
}) => {
  await setup(page)
  await click(page, 'Audio devices')
  await expect(input(page)).toHaveValue('')
  await expect(output(page)).toHaveValue('')
  expect(await page.evaluate(() => window.hardware.requests)).toEqual([])
  await click(page, 'Allow access')
  await expect(input(page).locator('option')).toHaveText([
    'System default',
    'MacBook Air Microphone',
    'Focusrite Scarlett 2i2 USB',
  ])
  await expect(output(page).locator('option')).toHaveText([
    'System default',
    'MacBook Air Speakers',
    'Focusrite Scarlett 2i2 USB',
  ])
  await expect.poll(() => live(page)).toBe(0)
  await input(page).selectOption('focus-in')
  await channels(page).selectOption('second')
  await output(page).selectOption('speakers')
  await expect(output(page)).toHaveValue('speakers')
  await click(page, 'Test input')
  await expect(button(page, 'Stop test')).toBeVisible()
  await expect
    .poll(async () => Number(await page.getByRole('meter').getAttribute('aria-valuenow')))
    .toBeGreaterThan(-20)
  expect(await live(page)).toBe(1)
  expect(await page.evaluate(() => window.hardware.requests.at(-1))).toMatchObject({
    deviceId: { exact: 'focus-in' },
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  })
  await dialog(page).screenshot({ path: '.artifacts/audio-devices.png', animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect.poll(() => live(page)).toBe(0)
  await page.reload()
  await click(page, 'Audio devices')
  await expect(input(page)).toHaveValue('focus-in')
  await expect(channels(page)).toHaveValue('second')
  await expect(output(page)).toHaveValue('speakers')
  expect(await page.evaluate(() => window.hardware.requests)).toHaveLength(0)
  await click(page, 'Test output')
  await expect.poll(() => page.evaluate(() => window.hardware.sinks)).toEqual(['speakers'])
  expect(await page.evaluate(() => window.hardware.context === window.hardware.master?.context)).toBe(true)
  await output(page).selectOption('')
  await expect.poll(() => page.evaluate(() => window.hardware.sinks)).toEqual(['speakers', ''])
  await input(page).selectOption('')
  await expect(channels(page)).toHaveValue('mono')
  await click(page, 'Done')
  await expect(dialog(page)).toHaveCount(0)
})

test('the count-in waits for audio input, releases it on cancel and excludes the lead-in from the WAV', async ({
  page,
}) => {
  await setup(page)
  await click(page, 'Disarm track 1')
  await click(page, 'Track 3 settings')
  await click(page, 'Microphone')
  await click(page, 'Tempo')
  await page.getByLabel('Tempo in BPM').fill('200')
  await page.getByLabel('Tempo in BPM').press('Enter')
  await page.keyboard.press('Escape')
  await click(page, 'Loop length')
  await click(page, '1 bar')
  await click(page, 'Count-in')
  await page.evaluate(() => {
    window.hardware.slow = true
  })
  await click(page, 'Record')
  await page.waitForFunction(() => window.hardware.requests.length === 1)
  await expect(page.locator('.count-beats')).toHaveCount(0)
  await page.evaluate(() => {
    window.hardware.slow = false
    window.hardware.next()
  })
  await expect(button(page, 'Cancel count-in')).toBeVisible()
  expect(await live(page)).toBe(1)
  await click(page, 'Stop')
  await expect.poll(() => live(page)).toBe(0)
  await expect(page.locator('.clip.audio')).toHaveCount(0)
  await expect(page.getByText(/No microphone signal/)).toHaveCount(0)

  // A loud signal during the count must be absent from the take.
  await click(page, 'Record')
  await page.waitForFunction(() => document.querySelector('.count-beats [aria-current]')?.textContent === '2')
  await page.evaluate(() => {
    for (const gain of window.hardware.gains) gain.gain.value = 0.025
  })
  await expect(button(page, 'Stop recording')).toBeVisible()
  await expect(button(page, 'Record')).toBeEnabled()
  await expect(page.locator('.clip.audio')).toHaveCount(1)
  await expect(button(page, 'Saved')).toBeVisible()
  expect(await live(page)).toBe(0)
  const url = '/api/projects/' + page.url().split('/').at(-1)
  const project: Project = (await (await page.request.get(url)).json()).project
  const clip = project.modules.find((m) => m.kind === 'recorder')!.tracks[2].clip
  if (clip?.kind !== 'audio') throw Error('Missing microphone take')
  expect(clip.duration).toBeCloseTo(1.2, 4)
  const wav = await (await page.request.get(url + '/audio/' + clip.asset)).body()
  let peak = 0
  for (let pos = 44; pos < wav.length; pos += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(pos)) / 32768)
  expect(peak).toBeGreaterThan(0.005)
  expect(peak).toBeLessThan(0.05)
})

test('recording from a chosen interface saves input 2 alone and stereo with independent channels', async ({
  page,
}) => {
  await setup(page)
  await click(page, 'Disarm track 1')
  await click(page, 'Track 3 settings')
  await click(page, 'Audio devices…')
  await click(page, 'Allow access')
  await input(page).selectOption('focus-in')
  await output(page).selectOption('focus-out')
  await expect(output(page)).toHaveValue('focus-out')
  await channels(page).selectOption('second')
  await click(page, 'Use on track 3')
  await expect(button(page, 'Track 3 settings')).toContainText('Focusrite')
  await expect(button(page, 'Disarm track 3')).toBeVisible()
  for (const mode of ['second', 'stereo', 'first', 'mono']) {
    if (mode !== 'second') {
      await click(page, 'Audio devices')
      await channels(page).selectOption(mode)
      await click(page, 'Done')
    }
    await click(page, 'Record')
    await expect(button(page, 'Stop recording')).toBeVisible()
    await expect(button(page, 'Audio devices')).toBeDisabled()
    await page.waitForTimeout(555)
    await click(page, 'Stop recording')
    await expect(button(page, 'Saved')).toBeVisible()
    await expect.poll(() => live(page)).toBe(0)
    const url = '/api/projects/' + page.url().split('/').at(-1)
    const project: Project = (await (await page.request.get(url)).json()).project
    expect(JSON.stringify(project)).not.toMatch(/focus-in|focus-out|Focusrite|MacBook Air/)
    const clip = project.modules.find((m) => m.kind === 'recorder')!.tracks[2].clip
    if (clip?.kind !== 'audio') throw Error('Missing interface recording')
    const wav = await (await page.request.get(url + '/audio/' + clip.asset)).body()
    const count = wav.readUInt16LE(22)
    expect(count).toBe(mode === 'stereo' ? 2 : 1)
    const peaks = Array.from({ length: count }, () => 0)
    for (let pos = 44; pos < wav.length; pos += 2) {
      const ch = ((pos - 44) / 2) % count
      peaks[ch] = Math.max(peaks[ch], Math.abs(wav.readInt16LE(pos)) / 32768)
    }
    if (mode === 'stereo') {
      expect(peaks[0]).toBeCloseTo(0.09, 1)
      expect(peaks[1]).toBeCloseTo(0.43, 1)
    } else if (mode === 'mono') {
      expect(peaks[0]).toBeGreaterThan(0.18)
      expect(peaks[0]).toBeLessThan(0.31)
    } else expect(peaks[0]).toBeCloseTo(mode === 'first' ? 0.09 : 0.43, 1)
  }
  await page.reload()
  await expect(button(page, 'Track 3 settings')).toContainText('Focusrite')
  await expect(page.locator('.clip.audio')).toHaveCount(1)
})

test('a browser output picker works without microphone access, carries the mix and releases the old stream', async ({
  page,
}) => {
  await setup(page, 'element')
  await click(page, 'Audio devices')
  await click(page, 'Choose output…')
  await expect(output(page)).toHaveValue('focus-out')
  expect(await page.evaluate(() => window.hardware.requests.length)).toBe(0)
  const state = () =>
    page.evaluate(() => {
      const { audio, stream, sinks, pick } = window.hardware
      return {
        bridge: audio?.srcObject === stream,
        paused: audio?.paused,
        muted: audio?.muted,
        track: stream?.getAudioTracks()[0].readyState,
        sinks,
        pick,
      }
    })
  expect(await state()).toEqual({
    bridge: true,
    paused: false,
    muted: false,
    track: 'live',
    sinks: ['focus-out'],
    pick: 1,
  })
  await page.evaluate(async () => {
    const ctx = new AudioContext()
    await ctx.resume()
    const meter = ctx.createAnalyser()
    ctx.createMediaStreamSource(window.hardware.stream!).connect(meter)
    const mute = ctx.createGain()
    mute.gain.value = 0
    meter.connect(mute).connect(ctx.destination)
    Object.assign(window, { monitor: meter })
  })
  const peak = () =>
    page.evaluate(() => {
      const node = (window as any).monitor as AnalyserNode
      const buffer = new Float32Array(node.fftSize)
      node.getFloatTimeDomainData(buffer)
      return Math.max(...buffer.map(Math.abs))
    })
  await click(page, 'Test output')
  await expect.poll(peak, { intervals: [20, 30, 50] }).toBeGreaterThan(0.001)
  await click(page, 'Done')
  await expect.poll(peak).toBeLessThan(0.0001)
  await click(page, 'Play')
  await expect.poll(peak).toBeGreaterThan(0.002)
  await click(page, 'Stop')
  await click(page, 'Audio devices')
  await page.evaluate(() => {
    window.hardware.rejectOutput = true
  })
  await click(page, 'Choose output…')
  await expect(dialog(page).getByRole('alert')).toContainText('denied')
  await expect(output(page)).toHaveValue('focus-out')
  await output(page).selectOption('')
  await expect(output(page)).toHaveValue('')
  expect(await state()).toMatchObject({ bridge: false, paused: true, track: 'ended' })
  expect(await page.evaluate(() => window.hardware.requests)).toEqual([])
})

test('permission errors, unplugging a selected device and missing input channels have safe recovery paths', async ({
  page,
}) => {
  await setup(page)
  await click(page, 'Audio devices')
  await page.evaluate(() => {
    window.hardware.denied = true
  })
  await click(page, 'Allow access')
  await expect(dialog(page).getByRole('alert')).toContainText('Allow microphone access')
  await page.evaluate(() => {
    window.hardware.denied = false
  })
  await click(page, 'Allow access')
  await expect(input(page).locator('option')).toHaveCount(3)
  await input(page).selectOption('built-in')
  await channels(page).selectOption('second')
  await click(page, 'Test input')
  await expect(dialog(page).getByRole('alert')).toContainText('one channel')
  await expect.poll(() => live(page)).toBe(0)
  await input(page).selectOption('focus-in')
  await expect(channels(page)).toHaveValue('mono')
  await page.evaluate(() => {
    window.hardware.wrongInput = true
  })
  await click(page, 'Test input')
  await expect(dialog(page).getByRole('alert')).toContainText('selected input is unavailable')
  await expect.poll(() => live(page)).toBe(0)
  await page.evaluate(() => {
    window.hardware.wrongInput = false
  })
  await click(page, 'Test input')
  await expect(button(page, 'Stop test')).toBeVisible()
  await page.evaluate(() => {
    window.hardware.plugged = false
    window.hardware.tracks.at(-1)?.dispatchEvent(new Event('ended'))
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  })
  await expect(dialog(page).getByRole('alert')).toContainText('disconnected')
  await expect(output(page).locator('option')).toHaveCount(2)
  await expect.poll(() => live(page)).toBe(0)
  await click(page, 'Done')
  await click(page, 'Track 1 settings')
  await click(page, 'Focusrite Scarlett 2i2 USB')
  await click(page, 'Record')
  await expect(page.getByText(/Audio input unavailable/)).toBeVisible()
  await expect(page.locator('.clip-roll rect')).toHaveCount(28)
  expect(await page.evaluate(() => window.hardware.requests.at(-1)?.deviceId)).toEqual({ exact: 'focus-in' })
  await click(page, 'Audio devices')
  await page.evaluate(() => {
    window.hardware.plugged = true
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  })
  await expect(output(page).locator('option')).toHaveCount(3)
  await output(page).selectOption('speakers')
  await expect(output(page)).toHaveValue('speakers')
  await page.evaluate(() => {
    window.hardware.rejectOutput = true
  })
  await output(page).selectOption('focus-out')
  await expect(dialog(page).getByRole('alert')).toContainText('denied')
  await expect(output(page)).toHaveValue('speakers')
  await click(page, 'Done')
  await expect(button(page, 'Saved')).toBeVisible()
  await page.reload()
  await page.evaluate(() => {
    window.hardware.rejectOutput = true
  })
  await click(page, 'Play')
  await expect(page.getByText(/Saved output unavailable/)).toBeVisible()
  await expect(button(page, 'Pause')).toBeVisible()
  await click(page, 'Stop')
  await click(page, 'Audio devices')
  await expect(output(page)).toHaveValue('')
})

test('closing a pending input check releases a late permission grant and leaves the page idle', async ({
  page,
}) => {
  await setup(page, 'system')
  await click(page, 'Audio devices')
  await expect(output(page)).toBeDisabled()
  await expect(dialog(page)).toContainText('follows your system output')
  await page.evaluate(() => {
    window.hardware.slow = true
  })
  await click(page, 'Test input')
  await expect.poll(() => page.evaluate(() => window.hardware.requests.length)).toBe(1)
  await click(page, 'Close')
  await page.evaluate(() => window.hardware.next())
  await expect.poll(() => page.evaluate(() => window.hardware.tracks.at(-1)?.readyState)).toBe('ended')
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Record')).toBeEnabled()
})

test('device settings and toolbar stay usable on a narrow phone and at layout breakpoints', async ({
  page,
}) => {
  await setup(page, 'element')
  for (const width of [320, 375, 390, 430, 759, 760, 910, 911, 1040, 1041, 1170, 1171, 1280, 1440]) {
    await page.setViewportSize({ width, height: width < 500 ? 620 : 840 })
    const bounds = await page.locator('.topbar').evaluate((el) => {
      const regions = Array.from(el.children).map((n) => n.getBoundingClientRect())
      return {
        outside: el.scrollWidth - el.clientWidth,
        overlap: regions.some((r, i) =>
          regions
            .slice(i + 1)
            .some(
              (b) =>
                Math.min(r.right, b.right) - Math.max(r.left, b.left) > 0.5 &&
                Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 0.5,
            ),
        ),
      }
    })
    expect(bounds.outside, 'toolbar at ' + width).toBeLessThan(2)
    expect(bounds.overlap, 'toolbar overlap at ' + width).toBe(false)
    if ([320, 390, 1440].includes(width)) {
      await click(page, 'Audio devices')
      await expect(button(page, 'Choose output…')).toBeVisible()
      expect(await dialog(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
      await page.screenshot({ path: '.artifacts/audio-' + width + '.png', animations: 'disabled' })
      await click(page, 'Done')
    }
  }
  await page.locator('.topbar').screenshot({ path: '.artifacts/audio-header.png', animations: 'disabled' })
})

test('losing the interface mid-take saves the partial clip, releases the mic and recovers playback', async ({
  page,
}) => {
  await setup(page, 'element')
  await click(page, 'Disarm track 1')
  await click(page, 'Track 3 settings')
  await click(page, 'Audio devices…')
  await click(page, 'Allow access')
  await input(page).selectOption('focus-in')
  await output(page).selectOption('focus-out')
  await expect(output(page)).toHaveValue('focus-out')
  await click(page, 'Use on track 3')
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await page.waitForTimeout(675)
  await page.evaluate(() => {
    window.hardware.plugged = false
    window.hardware.tracks.at(-1)?.dispatchEvent(new Event('ended'))
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  })
  await expect(button(page, 'Record')).toBeEnabled()
  await expect(page.locator('.clip.audio')).toHaveCount(1)
  await expect(button(page, 'Saved')).toBeVisible()
  await expect.poll(() => live(page)).toBe(0)
  const url = '/api/projects/' + page.url().split('/').at(-1)
  const project: Project = (await (await page.request.get(url)).json()).project
  const clip = project.modules.find((m) => m.kind === 'recorder')!.tracks[2].clip
  if (clip?.kind !== 'audio') throw Error('Missing partial take')
  expect(clip.duration).toBeGreaterThan(0.2)
  expect(Math.max(...clip.peaks)).toBeGreaterThan(0.1)
  await expect
    .poll(() => page.evaluate(() => window.hardware.stream?.getAudioTracks()[0].readyState))
    .toBe('ended')
  await click(page, 'Audio devices')
  await expect(output(page)).toHaveValue('')
  await expect(input(page)).toHaveValue('focus-in')
  await expect(dialog(page)).toContainText('saved input isn’t listed')
  await input(page).selectOption('built-in')
  await click(page, 'Done')
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await click(page, 'Stop')
})
