import { test, expect, type Page } from '@playwright/test'
import type { Project } from '../shared/model'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const click = (page: Page, name: string) => button(page, name).click()
async function saved(page: Page): Promise<{ revision: number; project: Project }> {
  await expect(button(page, 'Saved')).toBeVisible()
  return (await page.request.get('/api/projects/' + page.url().split('/').at(-1))).json()
}

test('the optional count-in is local, cancels without edits and never delays ordinary playback', async ({
  page,
}) => {
  await page.goto('/')
  const toggle = button(page, 'Count-in')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  const before = await saved(page)
  await click(page, 'Tempo')
  await click(page, '1 bar count-in')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await expect(page.locator('output')).toHaveAttribute('aria-label', 'Elapsed time')
  await click(page, 'Stop')

  for (const cancel of ['Stop', 'Cancel count-in', 'r', 'Space', 'Escape']) {
    await page.keyboard.press('r')
    await expect(button(page, 'Cancel count-in')).toBeVisible()
    await expect(toggle).toBeDisabled()
    await expect(button(page, 'Loop length')).toBeDisabled()
    await page.keyboard.press('d')
    if (cancel === 'Stop' || cancel === 'Cancel count-in') await click(page, cancel)
    else await page.keyboard.press(cancel)
    await expect(button(page, 'Record')).toBeEnabled()
    await expect(page.locator('output')).toHaveText('00:00.00')
  }
  expect(await saved(page)).toEqual(before)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible({ timeout: 1600 })
  await click(page, 'Stop')
})

// Move the audio clock deliberately across each beat and the recording boundary.
// The real oscillators and drum samples still receive their scheduled start times.
function observeCount() {
  const probe = {
    now: undefined as number | undefined,
    clicks: [] as { at: number; hz: number }[],
    drums: [] as number[],
    midi: [] as number[],
  }
  Object.assign(window, { probe })
  window.AudioContext = class extends AudioContext {
    get currentTime() {
      return probe.now ?? super.currentTime
    }
  }
  const tone = OscillatorNode.prototype.start
  OscillatorNode.prototype.start = function (at = 0) {
    const hz = this.frequency.value
    if (hz === 1500 || hz === 1030) {
      probe.now ??= at + 0.01
      probe.clicks.push({ at, hz })
    }
    tone.call(this, at)
  }
  const play = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (at = 0, ...args: [number?, number?]) {
    probe.drums.push(at)
    play.call(this, at, ...args)
  }
  const output = {
    id: 'clock',
    name: 'Sync test',
    open: async () => {},
    close: async () => {},
    clear: () => {},
    send: (message: number[]) => probe.midi.push(message[0]),
  }
  Object.defineProperty(navigator, 'requestMIDIAccess', {
    value: async () => ({ outputs: new Map([['clock', output]]) }),
  })
  return probe
}
declare global {
  interface Window {
    probe: ReturnType<typeof observeCount>
  }
}
const advance = (page: Page, seconds: number) =>
  page.evaluate((t) => {
    window.probe.now = window.probe.clicks[0].at + t
  }, seconds)

test('four clicks lead the project, external clock and newly captured notes at the chosen BPM', async ({
  page,
}) => {
  await page.addInitScript(observeCount)
  await page.goto('/')
  await click(page, 'Track 1 clip options')
  await click(page, 'Clear clip')
  await click(page, 'Tempo')
  await page.getByLabel('Tempo in BPM').fill('150')
  await page.getByLabel('Tempo in BPM').press('Enter')
  await page.keyboard.press('Escape')
  await click(page, 'Add Clock')
  await click(page, 'Clock menu')
  await click(page, 'Send MIDI clock…')
  await click(page, 'Sync test')
  await expect(button(page, 'Disconnect MIDI clock')).toBeVisible()
  await click(page, 'Count-in')
  await click(page, 'Record')
  const current = page.locator('.count-beats [aria-current]')
  await expect(current).toHaveText('1')
  const clicks = await page.evaluate(() => window.probe.clicks)
  expect(clicks.map((c) => c.hz)).toEqual([1500, 1030, 1030, 1030])
  for (const [i, c] of clicks.entries()) expect(c.at - clicks[0].at).toBeCloseTo(i * 0.4, 6)
  await advance(page, 0.41)
  await expect(current).toHaveText('2')
  await page.keyboard.press('a')
  await advance(page, 0.81)
  await expect(current).toHaveText('3')
  await page.locator('.topbar').screenshot({ path: '.artifacts/count-in.png', animations: 'disabled' })
  await advance(page, 1.21)
  await expect(current).toHaveText('4')
  await page.keyboard.down('s')
  await expect(page.locator('.step-number.now')).toHaveCount(0)
  await expect(page.locator('.clip-roll.live')).toHaveCount(0)
  expect(await page.evaluate(() => window.probe.midi)).toEqual([])
  expect(await page.evaluate(() => window.probe.drums)).toEqual([])

  // The downbeat gets scheduled in the last lookahead window.
  await advance(page, 1.55)
  await page.waitForFunction(() => window.probe.drums.length > 0)
  const scheduled = await page.evaluate(() => window.probe)
  expect(scheduled.drums[0] - clicks[0].at).toBeCloseTo(1.6, 6)
  expect(scheduled.midi.slice(0, 2)).toEqual([0xfa, 0xf8])
  await expect(button(page, 'Cancel count-in')).toBeVisible()
  // Release the held note just after beat one, before another scheduler tick.
  await page.evaluate(() => {
    window.probe.now = window.probe.clicks[0].at + 1.61
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS', key: 's' }))
  })
  await page.keyboard.up('s')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await advance(page, 1.8)
  await page.keyboard.down('d')
  await advance(page, 1.9)
  await page.keyboard.up('d')
  await click(page, 'Stop')
  const { project } = await saved(page)
  expect(project.click).toBe(false)
  expect(await page.evaluate(() => window.probe.clicks.length)).toBe(4)
  expect(await page.evaluate(() => window.probe.midi.at(-1))).toBe(0xfc)
  const clip = project.modules.find((m) => m.kind === 'recorder')!.tracks[0].clip
  if (clip?.kind !== 'synth') throw Error('Missing synth take')
  expect(clip.notes.map((n) => n.key)).toEqual([50, 52])
  expect(clip.notes[0].at).toBe(0)
  expect(clip.notes[1].at).toBeCloseTo(0.5, 6)
  expect(clip.notes[1].length).toBeCloseTo(0.25, 6)
})

test('the metronome continues after the count-in and held arpeggios start on the downbeat', async ({
  page,
}) => {
  await page.addInitScript(observeCount)
  await page.goto('/')
  await click(page, 'Track 1 clip options')
  await click(page, 'Clear clip')
  await click(page, 'Arpeggiator')
  await click(page, 'Arm track 2')
  await click(page, 'Loop length')
  await click(page, '1 bar')
  await click(page, 'Tempo')
  await page.getByLabel('Tempo in BPM').fill('240')
  await page.getByLabel('Tempo in BPM').press('Enter')
  await page.keyboard.press('Escape')
  await click(page, 'Metronome')
  await click(page, 'Count-in')
  await click(page, 'Record')
  await expect(button(page, 'Cancel count-in')).toBeVisible()
  await page.keyboard.press('a')
  await page.keyboard.down('s')
  await advance(page, 0.95)
  await page.waitForFunction(() => window.probe.clicks.length >= 5)
  // A busy UI can miss one timer callback around the downbeat.
  await advance(page, 1.055)
  await expect(button(page, 'Stop recording')).toBeVisible()
  await page.keyboard.up('s')
  for (let i = 1; i <= 3; i++) {
    await advance(page, 0.95 + i * 0.25)
    await page.waitForFunction((n) => window.probe.clicks.length >= n, 5 + i)
  }
  await advance(page, 2.01)
  await expect(button(page, 'Record')).toBeEnabled()
  const clicks = await page.evaluate(() => window.probe.clicks)
  expect(clicks.map((c) => c.hz)).toEqual([1500, 1030, 1030, 1030, 1500, 1030, 1030, 1030])
  for (const [i, c] of clicks.entries()) expect(c.at - clicks[0].at).toBeCloseTo(i * 0.25, 6)
  const { project } = await saved(page)
  const [synth, drums] = project.modules.find((m) => m.kind === 'recorder')!.tracks
  expect(drums.clip?.kind).toBe('drums')
  if (synth.clip?.kind !== 'synth') throw Error('Missing arpeggio')
  expect(synth.clip.notes[0]).toMatchObject({ at: 0, key: 50 })
  expect(synth.clip.notes.every((n) => n.key === 50)).toBe(true)
})
