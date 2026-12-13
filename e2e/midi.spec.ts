import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Project } from '../shared/model'

// Exercise the browser permission and device lifecycle without using hardware
// on the machine running the test.
function virtualMidi() {
  const access = { inputs: new Map<string, any>(), onstatechange: null as null | (() => void) }
  const midi = {
    access,
    requests: 0,
    deny: false,
    pending: false,
    grant: () => {},
    async request() {
      midi.requests++
      if (midi.deny) throw new DOMException('Denied', 'NotAllowedError')
      if (midi.pending)
        await new Promise<void>((resolve) => {
          midi.grant = resolve
        })
      return access
    },
    add(id: string, name: string) {
      const port = {
        id,
        name,
        state: 'connected',
        onmidimessage: null,
        opens: 0,
        busy: false,
        async open() {
          port.opens++
          if (port.busy) throw new DOMException('Already open', 'InvalidAccessError')
          access.onstatechange?.()
          return port
        },
        async close() {
          access.onstatechange?.()
          return port
        },
      }
      access.inputs.set(id, port)
      access.onstatechange?.()
    },
    unplug(id: string) {
      access.inputs.delete(id)
      access.onstatechange?.()
    },
    send(id: string, bytes: number[]) {
      access.inputs.get(id)?.onmidimessage?.({ data: Uint8Array.from(bytes) })
    },
  }
  midi.add('pads', 'Percussion pads')
  midi.add('keys', 'Studio Keys')
  Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: midi.request })
  Object.assign(window, { virtualMidi: midi })
  return midi
}
declare global {
  interface Window {
    virtualMidi: ReturnType<typeof virtualMidi>
  }
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const hit = (page: Page, name: string) => button(page, name).click({ timeout: 4000 })
const dialog = (page: Page) => page.getByRole('dialog', { name: 'MIDI input' })
const input = (page: Page) => page.getByRole('combobox', { name: 'Controller' })
const channel = (page: Page) => page.getByRole('combobox', { name: 'Channel', exact: true })
const key = (page: Page, pitch: number) => page.locator('[data-pitch="' + pitch + '"]')
const send = (page: Page, bytes: number[], id = 'keys') =>
  page.evaluate(({ id, bytes }) => window.virtualMidi.send(id, bytes), { id, bytes })
const faults = new Map<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  faults.set(page, errors)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.addInitScript(virtualMidi)
  await page.goto('/')
  await expect(button(page, 'MIDI In')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => window.virtualMidi.requests)).toBe(0)
})
test.afterEach(({ page }) => {
  expect(faults.get(page)).toEqual([])
  faults.delete(page)
})

test('chooses one controller and channel, plays chords and records velocity and pedal timing to an armed track', async ({
  page,
}) => {
  await hit(page, 'Project menu')
  await hit(page, 'New blank project')
  await expect(page.getByText('Start a new patch')).toBeVisible()
  await hit(page, 'Add MIDI Synth')
  await hit(page, 'Add 4-Track Recorder')
  await hit(page, 'MIDI Synth output')
  await hit(page, 'Track 1 input')
  await hit(page, 'MIDI In')
  await expect(dialog(page)).toBeVisible()
  await input(page).selectOption('keys')
  await channel(page).selectOption('3')
  await page.screenshot({ path: '.artifacts/midi-chooser.png', animations: 'disabled' })
  expect(await page.evaluate(() => window.virtualMidi.access.inputs.get('keys').opens)).toBe(0)
  await hit(page, 'Connect')
  const source = button(page, 'MIDI In')
  await expect(source).toContainText('Studio Keys')
  expect(await page.evaluate(() => window.virtualMidi.access.inputs.get('pads').opens)).toBe(0)
  await send(page, [0x92, 96, 98])
  await expect(source).toContainText('C7')
  await send(page, [0x92, 96, 0])
  await hit(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await send(page, [0x91, 62, 91])
  await send(page, [0x92, 65, 88], 'pads')
  await send(page, [0x92, 60, 109])
  await send(page, [0x92, 64, 41])
  await expect(source).toContainText('E4 +1')
  await expect(page.locator('.keyboard .pressed')).toHaveCount(2)
  await page
    .locator('.module.synth')
    .screenshot({ path: '.artifacts/midi-playing.png', animations: 'disabled' })
  await page.waitForTimeout(110)
  await send(page, [0x82, 64, 0])
  await send(page, [0xb2, 64, 127])
  await send(page, [0x92, 60, 0])
  await expect(key(page, 60)).toHaveClass(/pressed/)
  await expect(key(page, 64)).not.toHaveClass(/pressed/)
  await page.waitForTimeout(240)
  await send(page, [0xb2, 64, 0])
  await expect(page.locator('.keyboard .pressed')).toHaveCount(0)
  await hit(page, 'Stop')
  await expect(button(page, 'Saved')).toBeVisible()
  const response = await page.request.get('/api/projects/' + page.url().split('/').pop())
  const project: Project = (await response.json()).project
  const clip = project.modules.find((m) => m.kind === 'recorder')!.tracks[0].clip
  if (clip?.kind !== 'synth') throw new Error('Expected a recorded MIDI clip')
  const notes = clip.notes.sort((a, b) => a.key - b.key)
  expect(notes.map((n) => [n.key, n.velocity])).toEqual([
    [60, 109 / 127],
    [64, 41 / 127],
  ])
  expect(notes[0].length - notes[1].length).toBeGreaterThan(0.15)
  expect(JSON.stringify(project)).not.toContain('Studio Keys')
  await page.reload()
  await expect(page.locator('.clip-roll rect')).toHaveCount(2)
  await expect(source).toHaveText('MIDI In')
  expect(await page.evaluate(() => window.virtualMidi.requests)).toBe(0)
  // Only this controller take can make sound on the blank board, even after
  // reloading without an input. Verify both audio and performance data.
  await hit(page, 'Project menu')
  const mix = page.waitForEvent('download')
  await hit(page, 'Export mix as WAV')
  const wav = await readFile(await (await mix).path())
  let peak = 0
  for (let i = 44; i < wav.length; i += 4) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)))
  expect(peak).toBeGreaterThan(1500)
  await hit(page, 'Track 1 clip options')
  const file = page.waitForEvent('download')
  await hit(page, 'Export MIDI')
  const bytes = await readFile(await (await file).path())
  expect(bytes.includes(Buffer.from([0x90, 60, 109]))).toBe(true)
  expect(bytes.includes(Buffer.from([0x90, 64, 41]))).toBe(true)
})

test('a quick MIDI key press starts the idle arpeggiator even when the release arrives in the same batch', async ({
  page,
}) => {
  await hit(page, 'Arpeggiator')
  await expect(button(page, 'Arpeggiator')).toHaveAttribute('aria-pressed', 'true')
  await hit(page, 'MIDI In')
  await input(page).selectOption('keys')
  await hit(page, 'Connect')
  await expect(button(page, 'MIDI In')).toContainText('Studio Keys')
  const pitches = await page.evaluate(async () => {
    const start = OscillatorNode.prototype.start
    const notes: number[] = []
    OscillatorNode.prototype.start = function (time) {
      notes.push(Math.round(69 + 12 * Math.log2(this.frequency.value / 440)))
      return start.call(this, time)
    }
    try {
      for (const [status, key] of [
        [0x99, 45],
        [0x90, 48],
        [0x90, 60],
        [0x90, 72],
      ]) {
        window.virtualMidi.send('keys', [status, key, 103])
        window.virtualMidi.send('keys', [status, key, 0])
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
      return notes
    } finally {
      OscillatorNode.prototype.start = start
    }
  })
  // Each voice uses two oscillators. Check the fundamental of each voice.
  expect(pitches.filter((_, i) => i % 2 === 0)).toEqual([45, 48, 60, 72])
  await expect(page.locator('.keyboard .pressed')).toHaveCount(0)
})

test('keys and pads on one controller stay visible across channel filters and quick repeated taps', async ({
  page,
}) => {
  await hit(page, 'MIDI In')
  await input(page).selectOption('keys')
  await channel(page).selectOption('10')
  await hit(page, 'Test input')
  await expect(dialog(page)).toContainText('Press a key')
  const recent = dialog(page).getByRole('list', { name: 'Recent MIDI notes' })
  await page.evaluate(() => {
    for (const [status, key] of [
      [0x99, 45],
      [0x99, 45],
      [0x90, 48],
      [0x90, 60],
      [0x90, 72],
      [0x99, 45],
    ]) {
      window.virtualMidi.send('keys', [status, key, 98])
      window.virtualMidi.send('keys', [status, key, 0])
    }
  })
  await expect(recent.getByRole('listitem')).toHaveCount(6)
  await expect(recent.getByRole('listitem', { name: 'A2, channel 10, velocity 98' })).toHaveCount(3)
  await expect(recent.getByRole('listitem', { name: /channel 1, velocity 98, filtered/ })).toHaveCount(3)
  await expect(dialog(page)).toContainText('Choose All channels')
  await dialog(page).screenshot({ path: '.artifacts/midi-channels.png', animations: 'disabled' })
  await hit(page, 'Clear recent notes')
  await expect(recent).toHaveCount(0)
  await expect(dialog(page)).toContainText('Press a key')
  await send(page, [0x90, 60, 75])
  await expect(recent.getByRole('listitem')).toHaveCount(1)
  await expect(key(page, 60)).not.toHaveClass(/pressed/)
  await send(page, [0x80, 60, 0])
  await channel(page).selectOption('0')
  await expect(dialog(page)).not.toContainText('Choose All channels')
  await hit(page, 'Connect')
  await send(page, [0x99, 45, 126])
  await send(page, [0x90, 60, 90])
  await expect(button(page, 'MIDI In')).toContainText('C4 +1')
  await hit(page, 'MIDI In')
  await hit(page, 'Clear recent notes')
  await expect(recent).toHaveCount(0)
  await expect(key(page, 60)).toHaveClass(/pressed/)
  await send(page, [0x89, 45, 0])
  await send(page, [0x80, 60, 0])
  await expect(recent).toHaveCount(0)
  await expect(key(page, 60)).not.toHaveClass(/pressed/)
})

test('two synths can share one controller, switch inputs and reconnect without interrupting unrelated notes', async ({
  page,
}) => {
  await hit(page, 'Add MIDI Synth')
  const inputs = button(page, 'MIDI In')
  for (const index of [0, 1]) {
    await inputs.nth(index).click()
    await input(page).selectOption('keys')
    await channel(page).selectOption(String(index + 1))
    await hit(page, 'Connect')
  }
  expect(await page.evaluate(() => window.virtualMidi.access.inputs.get('keys').opens)).toBe(1)
  await send(page, [0x90, 55, 100])
  await send(page, [0x91, 60, 64])
  await expect(key(page, 55).first()).toHaveClass(/pressed/)
  await expect(key(page, 55).last()).not.toHaveClass(/pressed/)
  await expect(key(page, 60).last()).toHaveClass(/pressed/)
  await inputs.first().click()
  await input(page).selectOption('pads')
  await hit(page, 'Apply')
  await expect(key(page, 55).first()).not.toHaveClass(/pressed/)
  await expect(key(page, 60).last()).toHaveClass(/pressed/)
  await send(page, [0x90, 53, 77], 'pads')
  await expect(key(page, 53).first()).toHaveClass(/pressed/)
  await page.evaluate(() => window.virtualMidi.unplug('keys'))
  await expect(inputs.last()).toContainText('Offline')
  await expect(key(page, 60).last()).not.toHaveClass(/pressed/)
  await expect(key(page, 53).first()).toHaveClass(/pressed/)
  await page.evaluate(() => window.virtualMidi.add('keys', 'Studio Keys'))
  await expect(inputs.last()).toContainText('Studio Keys')
  await send(page, [0x91, 65, 80])
  await expect(key(page, 65).last()).toHaveClass(/pressed/)
  await inputs.last().click()
  await hit(page, 'Disconnect')
  await expect(key(page, 65).last()).not.toHaveClass(/pressed/)
  await expect(key(page, 53).first()).toHaveClass(/pressed/)
  await hit(page, 'MIDI Synth 2 menu')
  await hit(page, 'Remove')
  await expect(key(page, 53)).toHaveClass(/pressed/)
  await hit(page, 'MIDI Synth menu')
  await hit(page, 'Remove')
  expect(await page.evaluate(() => window.virtualMidi.access.inputs.get('pads').onmidimessage)).toBeNull()
})

test('identical device names stay distinguishable and an unplugged choice leaves the active port alone', async ({
  page,
}) => {
  await page.evaluate(() => window.virtualMidi.add('second', 'Studio Keys'))
  await hit(page, 'MIDI In')
  await input(page).selectOption({ label: 'Studio Keys (2)' })
  await hit(page, 'Connect')
  await expect(button(page, 'MIDI In')).toContainText('Studio Keys (2)')
  await send(page, [0x90, 62, 99])
  await send(page, [0x90, 67, 109], 'second')
  await expect(key(page, 62)).not.toHaveClass(/pressed/)
  await expect(key(page, 67)).toHaveClass(/pressed/)
  await hit(page, 'MIDI In')
  await input(page).selectOption({ label: 'Studio Keys (1)' })
  await page.evaluate(() => window.virtualMidi.unplug('keys'))
  await expect(dialog(page)).toContainText('Selected controller is offline')
  await hit(page, 'Close')
  await expect(key(page, 67)).toHaveClass(/pressed/)
  await send(page, [0x80, 67, 0], 'second')
  await expect(button(page, 'MIDI In').locator('.midi-detail')).toHaveText('Studio Keys')
})

test('MIDI note releases respect computer keys, and Stop clears pedal notes without disconnecting', async ({
  page,
}) => {
  await hit(page, 'MIDI In')
  await input(page).selectOption('keys')
  await hit(page, 'Connect')
  await page.keyboard.down('a')
  await expect(key(page, 48)).toHaveClass(/pressed/)
  await send(page, [0x90, 48, 100])
  await send(page, [0x90, 52, 92])
  await expect(page.locator('.keyboard .pressed')).toHaveCount(2)
  await send(page, [0xb0, 123, 0])
  await expect(key(page, 52)).not.toHaveClass(/pressed/)
  await expect(key(page, 48)).toHaveClass(/pressed/)
  await page.keyboard.up('a')
  await expect(key(page, 48)).not.toHaveClass(/pressed/)
  await send(page, [0xb0, 64, 127])
  await send(page, [0x90, 55, 112])
  await send(page, [0x80, 55, 0])
  await expect(key(page, 55)).toHaveClass(/pressed/)
  await hit(page, 'Stop')
  await expect(page.locator('.keyboard .pressed')).toHaveCount(0)
  await expect(button(page, 'MIDI In')).toContainText('Studio Keys')
  await send(page, [0x90, 55, 90])
  await expect(key(page, 55)).toHaveClass(/pressed/)
  await send(page, [0x90, 55, 0])
  await expect(key(page, 55)).not.toHaveClass(/pressed/)
})

test('permission denial, late connection, an unavailable port and disconnection have recoverable controls', async ({
  page,
}) => {
  await page.evaluate(() => {
    window.virtualMidi.deny = true
  })
  await hit(page, 'MIDI In')
  await expect(dialog(page).getByRole('alert')).toContainText('MIDI access was blocked')
  await page.evaluate(() => {
    const mock = window.virtualMidi
    mock.deny = false
    mock.access.inputs.clear()
  })
  await hit(page, 'Try again')
  await expect(dialog(page)).toContainText('No MIDI inputs found')
  await page.evaluate(() => {
    const mock = window.virtualMidi
    mock.add('keys', 'Studio Keys')
    mock.access.inputs.get('keys').busy = true
  })
  await expect(input(page)).toHaveValue('keys')
  await hit(page, 'Connect')
  await expect(button(page, 'MIDI In')).toContainText('Retry')
  await expect(page.getByText('Couldn’t open the MIDI input. Select MIDI In to retry.')).toBeVisible()
  await page.evaluate(() => {
    window.virtualMidi.access.inputs.get('keys').busy = false
  })
  await hit(page, 'MIDI In')
  await expect(dialog(page).getByRole('alert')).toContainText('Couldn’t open')
  await hit(page, 'Retry')
  await expect(button(page, 'MIDI In')).toContainText('Studio Keys')
  await send(page, [0x90, 61, 85])
  await expect(key(page, 61)).toHaveClass(/pressed/)
  await page.evaluate(() => window.virtualMidi.unplug('keys'))
  await expect(key(page, 61)).not.toHaveClass(/pressed/)
  await hit(page, 'MIDI In')
  await expect(dialog(page)).toContainText('Studio Keys is offline')
  await hit(page, 'Disconnect')
  await expect(button(page, 'MIDI In')).toHaveText('MIDI In')
})

test('unsupported browsers and a cancelled permission request keep the local keys playable', async ({
  page,
}) => {
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: undefined }),
  )
  await hit(page, 'MIDI In')
  await expect(dialog(page).getByRole('alert')).toContainText('Web MIDI')
  await hit(page, 'Close')
  await page.evaluate(() => {
    window.virtualMidi.pending = true
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: window.virtualMidi.request,
    })
  })
  await hit(page, 'MIDI In')
  await expect(dialog(page)).toContainText('Waiting for MIDI access')
  await hit(page, 'Cancel')
  await page.evaluate(() => window.virtualMidi.grant())
  await page.keyboard.down('a')
  await expect(key(page, 48)).toHaveClass(/pressed/)
  await page.keyboard.up('a')
  await expect(key(page, 48)).not.toHaveClass(/pressed/)
  expect(await page.evaluate(() => window.virtualMidi.access.onstatechange)).toBeNull()
})

test('a generic Firefox port can be tested silently and then used by the synth', async ({ page }) => {
  await page.evaluate(() => {
    const mock = window.virtualMidi
    mock.access.inputs.clear()
    mock.add('keys', 'unknown input port')
  })
  await hit(page, 'MIDI In')
  await expect(button(page, 'Mac MIDI')).toHaveCount(0)
  await expect(input(page).locator('option:checked')).toHaveText('MIDI input 1')
  await expect(dialog(page)).toContainText('browser couldn’t read')
  await hit(page, 'Test input')
  await expect(dialog(page)).toContainText('Press a key')
  await send(page, [0x90, 65, 101])
  await send(page, [0x80, 65, 0])
  await expect(dialog(page)).toContainText('F4 · Channel 1 · Velocity 101')
  await expect(key(page, 65)).not.toHaveClass(/pressed/)
  await hit(page, 'Connect')
  await send(page, [0x90, 67, 72])
  await expect(key(page, 67)).toHaveClass(/pressed/)
  expect(await page.evaluate(() => window.virtualMidi.access.inputs.get('keys').opens)).toBe(1)
  await hit(page, 'MIDI In')
  await hit(page, 'Disconnect')
  await expect(key(page, 67)).not.toHaveClass(/pressed/)
})

test('small screens show the device picker and an activity readout for all inputs', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 660 })
  await page.evaluate(() =>
    window.virtualMidi.add(
      'long',
      'An exceptionally long controller name for a stage keyboard with multiple virtual input ports',
    ),
  )
  await hit(page, 'MIDI In')
  await input(page).selectOption('long')
  expect(await dialog(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
  await page.screenshot({ path: '.artifacts/midi-mobile.png', animations: 'disabled' })
  await hit(page, 'Connect')
  await expect(button(page, 'MIDI In')).toContainText('An exceptionally long')
  expect(await page.locator('.synth-options').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(
    2,
  )
  await hit(page, 'MIDI In')
  await input(page).selectOption({ label: 'All inputs' })
  await hit(page, 'Apply')
  await send(page, [0x90, 60, 80])
  await send(page, [0x9f, 67, 95], 'pads')
  await expect(button(page, 'MIDI In')).toContainText('G4 +1')
  await expect(page.locator('.keyboard .pressed')).toHaveCount(2)
  await hit(page, 'MIDI In')
  await channel(page).selectOption('16')
  for (const note of [1, 13, 85, 97]) await send(page, [0x99, note, 115], 'pads')
  const recent = dialog(page).getByRole('list', { name: 'Recent MIDI notes' })
  await expect(recent.getByRole('listitem')).toHaveCount(6)
  expect(await recent.evaluate((ol) => ol.scrollWidth - ol.clientWidth)).toBeLessThan(2)
  expect(await dialog(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
  await dialog(page).screenshot({ path: '.artifacts/midi-channels-mobile.png', animations: 'disabled' })
})
