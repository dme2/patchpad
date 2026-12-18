import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Project } from '../shared/model'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const click = (page: Page, name: string) => button(page, name).click({ timeout: 4500 })
const settings = (page: Page, n: number) => button(page, 'Track ' + n + ' settings')
const title = (page: Page) => page.getByRole('textbox', { name: 'Track title' })

async function saved(page: Page) {
  await expect(button(page, 'Saved')).toBeVisible()
  const url = '/api/projects/' + page.url().split('/').at(-1)
  const project: Project = (await (await page.request.get(url)).json()).project
  return project.modules.find((m) => m.kind === 'recorder')!
}

async function expand(page: Page) {
  for (let n = 5; n <= 8; n++) {
    await click(page, 'Add track')
    await expect(page.locator('.track-line')).toHaveCount(n)
    await expect(settings(page, n)).toHaveText('Track ' + n)
  }
  await expect(button(page, 'Add track')).toBeDisabled()
}

async function rename(page: Page, n: number, value: string) {
  await settings(page, n).click()
  await click(page, 'Rename track')
  await expect(title(page)).toBeFocused()
  await title(page).fill(value)
  await title(page).press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

async function checkLayout(page: Page) {
  // A viewport change can re-fit the board between separate browser calls.
  const { card, note, last, jack, cursor } = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON()
    return {
      card: box('.module.recorder'),
      note: box('.module.note'),
      last: box('.track-line:last-child'),
      jack: box('[aria-label="Track 8 input"]'),
      cursor: box('.playhead'),
    }
  })
  expect(card.y + card.height).toBeLessThan(note.y)
  expect(last.y + last.height).toBeLessThan(card.y + card.height)
  expect(Math.abs(jack.y + jack.height / 2 - last.y - last.height / 2)).toBeLessThan(2)
  expect(cursor.y + cursor.height).toBeGreaterThan(last.y + last.height * 0.85)
  expect(cursor.y + cursor.height).toBeLessThan(card.y + card.height)
  expect(card.x).toBeGreaterThanOrEqual(0)
  expect(card.x + card.width).toBeLessThanOrEqual(page.viewportSize()!.width)
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.track-line')).toHaveCount(4)
  await page.evaluate(() => document.fonts.ready)
})

test('the recorder expands one row at a time, fits the board and only trims unused rows', async ({
  page,
}) => {
  const initial = await saved(page)
  const y = (await page.locator('.module.note').boundingBox())!.y
  await click(page, 'Add track')
  await click(page, 'Undo')
  await expect(page.locator('.track-line')).toHaveCount(4)
  expect((await page.locator('.module.note').boundingBox())!.y).toBeCloseTo(y)
  await expand(page)
  await checkLayout(page)
  await expect(button(page, 'Play 8-Track Recorder')).toBeVisible()
  expect((await saved(page)).tracks.slice(0, 4)).toEqual(initial.tracks)
  await click(page, '8-Track Recorder menu')
  await click(page, 'Remove last track')
  await expect(button(page, 'Add track')).toBeEnabled()
  await expect(page.locator('.track-line')).toHaveCount(7)
  await click(page, 'Undo')
  await expect(page.locator('.track-line')).toHaveCount(8)
  await click(page, 'Redo')
  await click(page, '7-Track Recorder menu')
  await click(page, 'Rename')
  await page.getByLabel('Module name').fill('Rough mixes')
  await click(page, 'Rename')
  await click(page, 'Add track')
  await expect(button(page, 'Play Rough mixes')).toBeVisible()
  await click(page, 'Track 8 input')
  await click(page, 'Drum Machine output')
  await click(page, 'Rough mixes menu')
  await expect(button(page, 'Remove last track')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 720 })
  await checkLayout(page)
  await expect(button(page, 'Track 8 input')).toBeInViewport()
  await page.screenshot({ path: '.artifacts/recorder-laptop.png' })
})

test('custom titles survive recording, export, reload and clearing a clip on track eight', async ({
  page,
}) => {
  await rename(page, 1, '  Keys  ')
  await expect(settings(page, 1)).toHaveText('Keys')
  await click(page, 'Disarm track 1')
  await expand(page)
  await rename(page, 8, 'Bass riff')
  await click(page, 'MIDI Synth output')
  await click(page, 'Track 8 input')
  await expect(settings(page, 8)).toHaveText('Bass riff')
  await expect(button(page, 'Disarm track 8')).toBeVisible()
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await page.keyboard.down('a')
  await page.waitForTimeout(180)
  await page.keyboard.up('a')
  await click(page, 'Stop')
  await expect(page.locator('.track-line').last().locator('.clip-roll rect')).toHaveCount(1)
  const tracks = (await saved(page)).tracks
  expect(tracks[7]).toMatchObject({
    title: 'Bass riff',
    source: tracks[0].source,
    clip: { kind: 'synth', notes: [{ key: 48 }] },
  })
  await page.reload()
  await expect(settings(page, 1)).toHaveText('Keys')
  await expect(settings(page, 8)).toHaveText('Bass riff')
  await expect(page.locator('.cable')).toHaveCount(3)
  await checkLayout(page)
  await page.screenshot({ path: '.artifacts/recorder-eight.png' })
  await click(page, 'Solo track 8')
  await click(page, 'Play 8-Track Recorder')
  await expect(button(page, 'Stop 8-Track Recorder')).toBeVisible()
  await click(page, 'Stop 8-Track Recorder')
  await click(page, 'Track 8 clip options')
  const midi = page.waitForEvent('download')
  await click(page, 'Export MIDI')
  const download = await midi
  expect(download.suggestedFilename()).toBe('Bass riff.mid')
  expect((await readFile(await download.path())).includes(Buffer.from([0x90, 48]))).toBe(true)
  await click(page, 'Track 8 clip options')
  await click(page, 'Edit piano roll')
  await expect(page.locator('.piano-editor h2')).toContainText('Bass riff')
  await click(page, 'Close piano roll')
  await click(page, 'Track 8 clip options')
  await click(page, 'Clear clip')
  await expect(settings(page, 8)).toHaveText('Bass riff')
  await rename(page, 8, '   ')
  await expect(settings(page, 8)).toHaveText('MIDI Synth')
  expect((await saved(page)).tracks[7].title).toBeUndefined()
  await click(page, 'Undo')
  await expect(settings(page, 8)).toHaveText('Bass riff')
  await expect(settings(page, 1)).toHaveText('Keys')
})

test('double-clicking a name supports typing, cancellation and independent recorder copies', async ({
  page,
}) => {
  await page.setViewportSize({ width: 980, height: 530 })
  await settings(page, 3).dblclick()
  await expect(title(page)).toBeFocused()
  await page.keyboard.type('Room 1')
  await page.keyboard.press('Enter')
  await expect(settings(page, 3)).toHaveText('Room 1')
  await settings(page, 3).dblclick()
  await expect(title(page)).toBeFocused()
  await page.keyboard.type('Replacement')
  await expect(title(page)).toHaveValue('Replacement')
  await page.keyboard.press('Escape')
  await expect(settings(page, 3)).toHaveText('Room 1')
  await page.setViewportSize({ width: 1440, height: 900 })
  await click(page, '4-Track Recorder menu')
  await click(page, 'Duplicate')
  const cards = page.locator('.module.recorder')
  await expect(cards).toHaveCount(2)
  await cards.last().getByRole('button', { name: 'Add track' }).click()
  await expect(cards.first().locator('.track-line')).toHaveCount(4)
  await expect(cards.last().locator('.track-line')).toHaveCount(5)
  await cards.last().getByRole('button', { name: 'Track 3 settings' }).click()
  await click(page, 'Rename track')
  await expect(title(page)).toHaveValue('Room 1')
  await title(page).fill('Room 2')
  await click(page, 'Rename')
  await expect(settings(page, 3)).toHaveText(['Room 1', 'Room 2'])
  await expect(page.locator('output')).toHaveText('00:00.00')
})

test.describe('stacked recorder', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('the last input can be patched and named by touch', async ({ page }) => {
    for (let i = 0; i < 4; i++) await button(page, 'Add track').tap()
    await settings(page, 8).tap()
    await button(page, 'Rename track').tap()
    await title(page).fill('Backing vocals')
    await button(page, 'Rename').tap()
    await button(page, 'Track 8 input').tap()
    await button(page, 'MIDI Synth output').tap()
    await expect(button(page, 'Disarm track 8')).toBeVisible()
    await expect(settings(page, 8)).toHaveText('Backing vocals')
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 740 })
      await page.locator('.module.recorder').scrollIntoViewIfNeeded()
      await checkLayout(page)
      await page.screenshot({ path: '.artifacts/recorder-phone-' + width + '.png' })
    }
    await saved(page)
    await page.reload()
    await expect(settings(page, 8)).toHaveText('Backing vocals')
  })
})
