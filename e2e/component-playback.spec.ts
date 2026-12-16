import { expect, test, type Page } from '@playwright/test'
import { encodeWave } from '../src/audio/codec'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const click = (page: Page, name: string) => button(page, name).click({ timeout: 5000 })
const drums = 'Drum Machine'
const recorder = '4-Track Recorder'
const tab = 'Tab Editor'
const play = (page: Page, name: string) => click(page, 'Play ' + name)
const stop = (page: Page, name: string) => click(page, 'Stop ' + name)
const expectPlaying = async (page: Page, ...names: string[]) => {
  for (const name of names) {
    const control = button(page, 'Stop ' + name)
    await expect(control).toHaveAttribute('aria-pressed', 'true')
    await expect(control.locator('.lucide-square')).toHaveCount(1)
  }
}
const expectIdle = async (page: Page, ...names: string[]) => {
  for (const name of names)
    await expect(button(page, 'Play ' + name)).toHaveAttribute('aria-pressed', 'false')
}
async function unplug(page: Page) {
  await click(page, 'Track 2 settings')
  await click(page, 'Disconnect input')
}
async function saved(page: Page) {
  await expect(button(page, 'Saved')).toBeVisible()
  return (await page.request.get('/api/projects/' + page.url().split('/').at(-1))).json()
}

type Sound = { voice: string; time: number }
declare global {
  interface Window {
    played: Sound[]
  }
}
async function observeAudio(page: Page) {
  await page.evaluate(() => {
    window.played = []
    const sample = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.played.push({ voice: 'sample', time: args[0] ?? 0 })
      return sample.apply(this, args)
    }
    const osc = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (time) {
      const voice =
        this.type === 'custom' ? 'tab' : [1030, 1500].includes(this.frequency.value) ? 'click' : 'synth'
      window.played.push({ voice, time: time ?? 0 })
      return osc.call(this, time)
    }
  })
}
const events = (page: Page) => page.evaluate(() => window.played)
const clear = (page: Page) =>
  page.evaluate(() => {
    window.played = []
  })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(button(page, 'Play ' + drums)).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
})

test('plays exactly the connected audio from either end and leaves the project unchanged', async ({
  page,
}) => {
  await click(page, 'Add Tab Editor')
  await page.keyboard.press('5')
  const before = await saved(page)
  await expect(button(page, 'Play ' + drums)).toHaveAttribute('title', /4-Track Recorder/)
  await expect(button(page, 'Play ' + tab)).toHaveAttribute('title', 'Play Tab Editor only')
  await observeAudio(page)
  await play(page, drums)
  await expectPlaying(page, drums, recorder)
  await expectIdle(page, tab)
  await expect(page.locator('.tab-cell.now')).toHaveCount(0)
  await expect(page.locator('.step-number.now')).toHaveCount(1)
  await expect(page.locator('.marks')).not.toHaveAttribute('aria-valuenow', '0')
  await expect(page.locator('.transport output')).toHaveText('00:00.00')
  const sounds = await events(page)
  expect(sounds.some((e) => e.voice === 'tab')).toBe(false)
  const sample = sounds.find((e) => e.voice === 'sample')!
  const synth = sounds.find((e) => e.voice === 'synth')!
  expect(sample.time).toBe(synth.time)
  await page.screenshot({ path: '.artifacts/component-group.png' })
  await stop(page, recorder)
  await expectIdle(page, recorder, drums, tab)
  await expect(page.locator('.marks')).toHaveAttribute('aria-valuenow', '0')
  await play(page, recorder)
  await expectPlaying(page, recorder, drums)
  await stop(page, drums)
  await clear(page)
  await play(page, tab)
  await expectPlaying(page, tab)
  await expectIdle(page, recorder, drums)
  await expect(page.locator('.tab-cell.now')).toHaveCount(6)
  await expect(page.locator('.step-number.now')).toHaveCount(0)
  expect((await events(page)).map((e) => e.voice)).toEqual(['tab'])
  await stop(page, tab)
  expect(await saved(page)).toEqual(before)
})

test('unpatched groups overlap independently, and the global controls still play and stop the board', async ({
  page,
}) => {
  await unplug(page)
  await observeAudio(page)
  await play(page, recorder)
  await expectPlaying(page, recorder)
  await expectIdle(page, drums)
  await expect(page.locator('.step-number.now')).toHaveCount(0)
  await expect(page.locator('.marks')).not.toHaveAttribute('aria-valuenow', '0')
  expect(new Set((await events(page)).map((e) => e.voice))).toEqual(new Set(['synth']))
  await play(page, drums)
  await expectPlaying(page, drums, recorder)
  await expect(button(page, 'Play')).toBeVisible()
  await page.locator('.marks').press('ArrowRight')
  const position = Number(await page.locator('.marks').getAttribute('aria-valuenow'))
  expect(position).toBeGreaterThanOrEqual(2)
  await stop(page, drums)
  await expectPlaying(page, recorder)
  await expect(page.locator('.marks')).not.toHaveAttribute('aria-valuenow', String(position))
  await expect(page.locator('.step-number.now')).toHaveCount(0)
  await stop(page, recorder)
  await clear(page)
  await play(page, drums)
  await expectPlaying(page, drums)
  await expectIdle(page, recorder)
  expect(new Set((await events(page)).map((e) => e.voice))).toEqual(new Set(['sample']))
  await expect(page.locator('.playhead')).toHaveCSS('left', '0px')
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await expectPlaying(page, drums, recorder)
  await stop(page, recorder)
  await expectPlaying(page, drums)
  await expectIdle(page, recorder)
  await play(page, recorder)
  await click(page, 'Stop')
  await expectIdle(page, drums, recorder)
})

test('adding and removing cables updates a running group and merges two playing groups', async ({ page }) => {
  await play(page, recorder)
  await expectPlaying(page, drums, recorder)
  await unplug(page)
  await expectIdle(page, drums)
  await expectPlaying(page, recorder)
  await play(page, drums)
  await expectPlaying(page, drums, recorder)
  await click(page, 'Drum Machine output')
  await click(page, 'Track 2 input')
  await expectPlaying(page, drums, recorder)
  await stop(page, drums)
  await expectIdle(page, drums, recorder)
  await play(page, drums)
  await click(page, 'Undo')
  await expectPlaying(page, drums)
  await expectIdle(page, recorder)
  await click(page, 'Redo')
  await expectPlaying(page, drums, recorder)
  await stop(page, recorder)
  await expectIdle(page, drums, recorder)
})

test('the tab grid and expanded editor follow a shared clock through to a recorder', async ({ page }) => {
  await click(page, 'Add Tab Editor')
  await page.keyboard.press('0')
  await page.keyboard.press('Space')
  await expectPlaying(page, tab)
  await expectIdle(page, drums, recorder)
  await page.keyboard.press('Space')
  await expectIdle(page, tab)
  await click(page, 'Add Clock')
  await click(page, 'Clock output')
  await click(page, 'Tab Editor clock input')
  await click(page, 'Clock output')
  await click(page, 'Drum Machine clock input')
  await observeAudio(page)
  await click(page, 'Expand tab editor')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await expect(page.locator('.step-number.now')).toHaveCount(1)
  await expect(page.locator('.beat-lights .lit')).toHaveCount(1)
  const notes = await events(page)
  const first = ['synth', 'tab', 'sample'].map((voice) => notes.find((n) => n.voice === voice)!.time)
  expect(new Set(first).size).toBe(1)
  await page.keyboard.press('Escape')
  await expectPlaying(page, drums, tab, recorder)
  await click(page, 'Stop clock')
  await expectIdle(page, drums, tab, recorder)
  await click(page, 'Start clock')
  await expectPlaying(page, drums, tab, recorder)
  await stop(page, tab)
  await expect(button(page, 'Start clock')).toBeVisible()
  await expectIdle(page, drums, tab, recorder)
})

test('the metronome ticks just once for overlapping groups and count-in only applies to recording', async ({
  page,
}) => {
  await unplug(page)
  await click(page, 'Count-in')
  await click(page, 'Metronome')
  await observeAudio(page)
  await play(page, drums)
  await expectPlaying(page, drums)
  await play(page, recorder)
  await expectPlaying(page, recorder)
  await expect
    .poll(async () => (await events(page)).filter((e) => e.voice === 'click').length)
    .toBeGreaterThanOrEqual(2)
  const clicks = (await events(page)).filter((e) => e.voice === 'click')
  expect(clicks[1].time - clicks[0].time).toBeCloseTo(60 / 108, 4)
  expect((await events(page)).find((e) => e.voice === 'sample')!.time).toBe(clicks[0].time)
  await click(page, 'Record')
  await expect(button(page, 'Cancel count-in')).toBeVisible()
  await expect(button(page, 'Play ' + drums)).toBeDisabled()
  await expect(button(page, 'Play ' + recorder)).toBeDisabled()
  await expect(page.locator('.step-number.now')).toHaveCount(0)
  await click(page, 'Cancel count-in')
  await expectIdle(page, drums, recorder)
  await expect(button(page, 'Play ' + drums)).toBeEnabled()
})

test('a one-bar phrase finishes independently with looping off, even when another track is soloed', async ({
  page,
}) => {
  await unplug(page)
  await click(page, 'Loop playback')
  await click(page, 'Solo track 1')
  await observeAudio(page)
  await play(page, recorder)
  await expectPlaying(page, recorder)
  await play(page, drums)
  await expectPlaying(page, drums)
  expect((await events(page)).some((e) => e.voice === 'sample')).toBe(true)
  await expectIdle(page, drums)
  await expectPlaying(page, recorder)
  await expect(page.locator('.step-number.now')).toHaveCount(0)
  await click(page, 'Stop')
})

test('cancelling a pending start cannot resurrect that group or stop a different one', async ({ page }) => {
  await unplug(page)
  await page.evaluate(() => {
    const Real = window.AudioContext
    const state = { waiting: true, reads: 0 }
    Object.assign(window, { pendingAudio: state })
    window.AudioContext = class extends Real {
      get currentTime() {
        state.reads++
        return state.waiting ? 0 : super.currentTime
      }
    }
  })
  await observeAudio(page)
  await play(page, recorder)
  await page.waitForFunction(() => (window as any).pendingAudio.reads > 2)
  await stop(page, recorder)
  await play(page, drums)
  await page.evaluate(() => {
    ;(window as any).pendingAudio.waiting = false
  })
  await expectPlaying(page, drums)
  await expect.poll(async () => (await events(page)).length).toBeGreaterThan(1)
  await expectIdle(page, recorder)
  expect((await events(page)).every((e) => e.voice === 'sample')).toBe(true)
  await click(page, 'Stop')
})

test('two recorders can cue, play and seek separately before sharing a source', async ({ page }) => {
  const other = recorder + ' 2'
  await click(page, 'Add ' + recorder)
  const marks = (name: string) => page.getByRole('region', { name, exact: true }).locator('.marks')
  await marks(other).press('ArrowRight')
  await marks(other).press('ArrowRight')
  await marks(recorder).press('ArrowRight')
  await expect(marks(other)).toHaveAttribute('aria-valuenow', '2')
  await expect(marks(recorder)).toHaveAttribute('aria-valuenow', '1')
  await play(page, drums)
  await expectPlaying(page, recorder, drums)
  await expectIdle(page, other)
  await expect(marks(recorder)).not.toHaveAttribute('aria-valuenow', '0')
  await expect(marks(other)).toHaveAttribute('aria-valuenow', '2')
  await play(page, other)
  await expectPlaying(page, other)
  await expect(marks(other)).not.toHaveAttribute('aria-valuenow', '0')
  const box = (await marks(other).boundingBox())!
  await page.mouse.click(box.x + box.width * 0.77, box.y + 4)
  await expect(marks(other)).toHaveAttribute('aria-valuenow', /1[2-5]/)
  await expect(marks(recorder)).toHaveAttribute('aria-valuenow', /^[1-8]$/)
  await click(page, 'Return to start')
  await expect(marks(recorder)).toHaveAttribute('aria-valuenow', '0')
  await expect(marks(other)).toHaveAttribute('aria-valuenow', '0')
  await click(page, 'Stop')
  await click(page, 'MIDI Synth output')
  await page
    .getByRole('region', { name: other, exact: true })
    .getByRole('button', { name: 'Track 1 input', exact: true })
    .click()
  await play(page, other)
  await expectPlaying(page, drums, recorder, other)
  await stop(page, drums)
  await expectIdle(page, drums, recorder, other)
})

test('a slow recorder WAV never blocks or restarts an unrelated instrument', async ({ page }) => {
  await unplug(page)
  const tone = Float32Array.from({ length: 96000 }, (_, i) => 0.4 * Math.sin(i / 17))
  await click(page, 'Track 3 settings')
  const file = page.waitForEvent('filechooser')
  await click(page, 'Import audio…')
  await (
    await file
  ).setFiles({ name: 'test.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeWave([tone], 48000)) })
  await expect(page.locator('.clip.audio')).toHaveCount(1)
  await saved(page)
  await page.reload()
  let requests = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/audio/*', async (route) => {
    requests++
    await gate
    await route.continue()
  })
  await observeAudio(page)
  await play(page, drums)
  await expectPlaying(page, drums)
  expect(requests).toBe(0)
  await play(page, recorder)
  await expect.poll(() => requests).toBe(1)
  await expect(page.locator('.recorder .module-play .spin')).toBeVisible()
  await stop(page, recorder)
  await expectPlaying(page, drums)
  const response = page.waitForResponse('**/audio/*')
  release()
  await response
  await expectIdle(page, recorder)
  await expectPlaying(page, drums)
  await stop(page, drums)
  await clear(page)
  await play(page, recorder)
  await expectPlaying(page, recorder)
  await expectIdle(page, drums)
  expect((await events(page)).some((e) => e.voice === 'sample')).toBe(true)
  await stop(page, recorder)
})

test.describe('touch playback', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('the stacked view keeps transport controls usable', async ({ page }) => {
    const tap = (name: string) => button(page, name).tap({ timeout: 5000 })
    await tap('Play ' + drums)
    await expectPlaying(page, recorder, drums)
    await page.screenshot({ path: '.artifacts/component-phone.png' })
    await tap('Stop ' + recorder)
    await expectIdle(page, drums, recorder)
    await tap('Add Tab Editor')
    await expect(page.locator('section.tab')).toBeInViewport({ ratio: 0.9 })
    await tap('Play ' + tab)
    await expectPlaying(page, tab)
    await expectIdle(page, drums, recorder)
    await tap('Stop ' + tab)
  })
})
