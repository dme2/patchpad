import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Project } from '../shared/model'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const click = (page: Page, name: string) => button(page, name).click({ timeout: 4500 })
const selected = (page: Page, bar: number) =>
  expect(button(page, 'Drum bar ' + bar)).toHaveAttribute('aria-pressed', 'true')
const pad = (page: Page, name: string, enabled: boolean) =>
  expect(button(page, name)).toHaveAttribute('aria-pressed', String(enabled))
async function saved(page: Page) {
  await expect(button(page, 'Saved')).toBeVisible()
  const url = '/api/projects/' + page.url().split('/').at(-1)
  const project: Project = (await (await page.request.get(url)).json()).project
  return {
    project,
    drum: project.modules.find((m) => m.kind === 'drums')!,
    track: project.modules.find((m) => m.kind === 'recorder')!.tracks[1],
  }
}
async function firstBar(page: Page) {
  await click(page, 'Drum Machine menu')
  await click(page, 'Clear pattern')
  await click(page, 'Kick step 1')
  await click(page, 'Make 4 bars')
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(button(page, 'Make 4 bars')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
})

test('extends the last four bars, edits pages independently and saves the loop in one undoable change', async ({
  page,
}) => {
  const card = page.locator('.module.drums')
  await card.screenshot({ path: '.artifacts/drums-one.png' })
  await firstBar(page)
  await selected(page, 1)
  await expect(card.locator('.pad')).toHaveCount(64)
  await click(page, 'Drum bar 2')
  await pad(page, 'Kick step 1', true)
  await click(page, 'Snare step 4')
  await click(page, 'Drum bar 1')
  await pad(page, 'Snare step 4', false)
  await click(page, 'Add 4 bars')
  await selected(page, 5)
  await click(page, 'Drum bar 6')
  await pad(page, 'Snare step 4', true)
  await click(page, 'Clap step 15')
  await card.screenshot({ path: '.artifacts/drums-eight.png' })
  await click(page, 'Previous 4 drum bars')
  await click(page, 'Drum bar 2')
  await pad(page, 'Clap step 15', false)
  await click(page, 'Next 4 drum bars')
  await click(page, 'Drum bar 8')
  await click(page, 'Drum Machine menu')
  await click(page, 'Clear bar 8')
  await expect(card.locator('.pad.on')).toHaveCount(0)
  await click(page, 'Add 4 bars')
  await selected(page, 9)
  await expect(button(page, 'Loop length')).toHaveText('12 bars')
  await expect(page.locator('.marks span:not(.playhead)')).toHaveText(['1', '3', '5', '7', '9', '11'])
  await click(page, 'Undo')
  await expect(button(page, 'Loop length')).toHaveText('8 bars')
  await expect(card.locator('.drum-position')).toHaveText('Bar 8/8')
  await click(page, 'Redo')
  await click(page, 'Drum bar 10')
  await pad(page, 'Clap step 15', true)
  await click(page, 'Drum bar 12')
  await expect(card.locator('.pad.on')).toHaveCount(0)
  const { drum, project } = await saved(page)
  expect(project.bars).toBe(12)
  expect(drum.pattern.every((r) => r.length === 12 * 16)).toBe(true)
  await page.reload()
  await expect(button(page, 'Loop length')).toHaveText('12 bars')
  await click(page, 'Next 4 drum bars')
  await click(page, 'Next 4 drum bars')
  await click(page, 'Drum bar 10')
  await pad(page, 'Clap step 15', true)
  await pad(page, 'Snare step 4', true)
  await click(page, 'Drum Machine menu')
  await click(page, 'Remove last 4 bars')
  await expect(card.locator('.drum-position')).toHaveText('Bar 8/8')
  await expect(button(page, 'Loop length')).toHaveText('12 bars')
  await click(page, 'Undo')
  expect((await saved(page)).drum).toEqual(drum)
})

test('the grid follows playback until a bar is selected for editing and can follow again', async ({
  page,
}) => {
  await firstBar(page)
  await click(page, 'Add 4 bars')
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await selected(page, 1)
  await click(page, 'Next 4 drum bars')
  await selected(page, 5)
  await click(page, 'Clap step 15')
  const ruler = (await page.locator('.marks').boundingBox())!
  const seek = (bar: number) => page.mouse.click(ruler.x + ((bar - 1 + 0.15) / 8) * ruler.width, ruler.y + 5)
  await seek(4)
  await expect(button(page, 'Follow drum playback')).toHaveText('4/8')
  await selected(page, 5)
  await expect(page.locator('.step-number.now')).toHaveCount(0)
  await click(page, 'Follow drum playback')
  await selected(page, 4)
  await seek(6)
  await selected(page, 6)
  await expect(page.locator('.step-number.now')).toHaveCount(1)
  await click(page, 'Stop')
  await selected(page, 5)
  await pad(page, 'Clap step 15', true)
  await click(page, 'Drum bar 6')
  await pad(page, 'Clap step 15', false)
})

async function exportDrums(page: Page) {
  await click(page, 'Track 2 clip options')
  const downloaded = page.waitForEvent('download')
  await click(page, 'Export MIDI')
  const bytes = await readFile(await (await downloaded).path())
  const hits: number[] = []
  let tick = 0
  // Single-track export with a tempo event, note pairs and an end marker.
  let i = 22
  while (i < bytes.length) {
    let delta = 0
    do {
      delta = delta * 128 + (bytes[i] & 127)
    } while (bytes[i++] & 128)
    tick += delta
    const status = bytes[i++]
    if (status === 0xff) {
      i += bytes[i + 1] + 2
    } else {
      if (status === 0x99) hits.push(tick)
      i += 2
    }
  }
  return { hits, tick }
}

declare global {
  interface Window {
    drumTimes: number[]
  }
}

function watchDrums(page: Page) {
  return page.evaluate(() => {
    window.drumTimes = []
    const play = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (time = 0, ...args: [number?, number?]) {
      window.drumTimes.push(time)
      play.call(this, time, ...args)
    }
  })
}

test('extending during playback keeps the beat without restarting the loop', async ({ page }) => {
  await firstBar(page)
  for (const step of [5, 9, 13]) await click(page, 'Kick step ' + step)
  await watchDrums(page)
  await click(page, 'Play')
  await page.waitForFunction(() => window.drumTimes.length >= 2)
  await click(page, 'Add 4 bars')
  await page.waitForFunction(() => window.drumTimes.length >= 5)
  await click(page, 'Stop')
  const hits = await page.evaluate(() => window.drumTimes)
  for (let i = 1; i < 4; i++) expect(hits[i] - hits[i - 1]).toBeCloseTo(60 / 108, 5)
  expect(hits[4] - hits[0]).toBeCloseTo((4 * 60) / 108, 5)
})

test('scheduled drum hits, the recorded take and MIDI match, including across the fourth bar', async ({
  page,
}) => {
  await firstBar(page)
  await click(page, 'Drum bar 4')
  await click(page, 'Snare step 2')
  await click(page, 'Add 4 bars')
  await click(page, 'Drum bar 8')
  await click(page, 'Clap step 15')
  await click(page, 'Disarm track 1')
  await click(page, 'Arm track 2')
  await click(page, 'Tempo')
  await page.getByLabel('Tempo in BPM').fill('240')
  await page.getByLabel('Tempo in BPM').press('Enter')
  await page.keyboard.press('Escape')
  await watchDrums(page)
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await expect(button(page, 'Add 4 bars')).toBeDisabled()
  await expect(button(page, 'Kick step 1')).toBeDisabled()
  await expect(button(page, 'Record')).toBeEnabled({ timeout: 14000 })
  const beats = [0, 4, 8, 12, 12.28, 16, 20, 24, 28, 28.28, 31.5]
  const times = await page.evaluate(() => window.drumTimes)
  expect(times).toHaveLength(beats.length)
  times.forEach((at, i) => expect((at - times[0]) * 4).toBeCloseTo(beats[i], 5))
  const { track } = await saved(page)
  if (track.clip?.kind !== 'drums') throw Error('No drum take')
  expect(track.clip.hits.map((h) => h.at)).toEqual(beats)
  const recordedTicks = beats.map((b) => Math.round(b * 480))
  expect(await exportDrums(page)).toEqual({ hits: recordedTicks, tick: 32 * 480 })
  await click(page, 'Add 4 bars')
  await selected(page, 9)
  await expect(page.locator('.drum-live')).toBeVisible()
  await click(page, 'Hi-hat step 9')
  const { track: live } = await saved(page)
  expect(live.liveDrums).toBe(true)
  expect(live.clip).toEqual(track.clip)
  await page.reload()
  await expect(page.locator('.drum-live')).toBeVisible()
  const extra = [32, 34, 36, 40, 44, 44.28, 47.5].map((b) => Math.round(b * 480))
  expect(await exportDrums(page)).toEqual({ hits: [...recordedTicks, ...extra], tick: 48 * 480 })
  await click(page, 'Track 2 settings')
  await click(page, 'Play recorded drums')
  await expect(page.locator('.drum-live')).toHaveCount(0)
  expect((await exportDrums(page)).hits).toEqual(recordedTicks)
  await click(page, 'Track 2 settings')
  await click(page, 'Play live drum pattern')
  await expect(page.locator('.drum-live')).toBeVisible()
})

test.describe('touch drum sequencer', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } })
  test('the 32-bar limit, last pad and group navigation work at phone width', async ({ page }) => {
    await button(page, 'Make 4 bars').tap()
    for (let i = 8; i <= 32; i += 4) {
      await button(page, 'Add 4 bars').tap()
      await selected(page, i - 3)
      await expect(button(page, 'Loop length')).toHaveText(i + ' bars')
    }
    await expect(button(page, 'Add 4 bars')).toBeDisabled()
    await expect(button(page, 'Next 4 drum bars')).toBeDisabled()
    await button(page, 'Drum bar 32').tap()
    await button(page, 'Clap step 16').tap()
    await pad(page, 'Clap step 16', true)
    const card = page.locator('.module.drums')
    await card.screenshot({ path: '.artifacts/drums-phone.png' })
    expect(await card.locator('.drum-options').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThan(2)
    await button(page, 'Previous 4 drum bars').tap()
    await selected(page, 25)
    await pad(page, 'Clap step 16', false)
    const { drum } = await saved(page)
    expect(drum.pattern[3].at(-1)).toBe(true)
    expect(drum.pattern[3]).toHaveLength(512)
  })
})
