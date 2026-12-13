import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Project, Tab } from '../shared/model'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const hit = (page: Page, name: string) => button(page, name).click({ timeout: 4000 })
const cell = (page: Page, r: number, c: number) =>
  page.locator('[data-tab-cell="' + (r - 1) + '-' + (c - 1) + '"]')
const saved = async (page: Page): Promise<Project> => {
  await expect(button(page, 'Saved')).toBeVisible()
  const response = await page.request.get('/api/projects/' + page.url().split('/').pop())
  return (await response.json()).project
}
const tab = (p: Project) => p.modules.find((m) => m.kind === 'tab') as Tab
const errors = new Map<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const messages: string[] = []
  errors.set(page, messages)
  page.on('pageerror', (e) => messages.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') messages.push(m.text())
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'MIDI Synth' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
})
test.afterEach(async ({ page }) => {
  expect(errors.get(page)).toEqual([])
  errors.delete(page)
})
const empty = async (page: Page) => {
  await hit(page, 'Project menu')
  await hit(page, 'New blank project')
  await expect(page.getByText('Start a new patch')).toBeVisible()
  await hit(page, 'Add Tab Editor')
  await expect(page.getByRole('grid')).toBeVisible()
}

test('routes digits to the selected fret after adding a tab, switching strings and using the editor controls', async ({
  page,
}) => {
  await hit(page, 'Add Tab Editor')
  await page.keyboard.press('5')
  await expect(cell(page, 1, 1)).toHaveText('5')
  await cell(page, 6, 4).click()
  await hit(page, '5 strings')
  await page.keyboard.type('12')
  await expect(cell(page, 5, 4)).toHaveText('12')
  await hit(page, '4 strings')
  await page.keyboard.press('0')
  await expect(cell(page, 4, 4)).toHaveText('0')
  await hit(page, 'Show frets 12 to 24')
  await page.keyboard.type('18')
  await expect(cell(page, 4, 4)).toHaveText('18')
  await hit(page, 'Tab tuning')
  await hit(page, 'Apply tuning')
  await page.keyboard.press('7')
  await expect(cell(page, 4, 4)).toHaveText('7')
  await hit(page, 'Play open string 2, D2')
  await page.keyboard.press('3')
  await expect(cell(page, 2, 4)).toHaveText('3')
  await hit(page, 'Expand tab editor')
  await hit(page, 'Play column')
  await page.keyboard.type('24')
  await expect(cell(page, 2, 4)).toHaveText('24')
  await hit(page, 'Close')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('9')
  await expect(cell(page, 2, 5)).toHaveText('9')
  await page.locator('.note textarea').fill('Notes ')
  await page.keyboard.type('003')
  await expect(page.locator('.note textarea')).toHaveValue('Notes 003')
  await expect(cell(page, 2, 5)).toHaveText('9')
  await saved(page)
  await page.reload()
  await expect(cell(page, 2, 4)).toHaveText('24')
  await expect(cell(page, 2, 5)).toHaveText('9')
})

test('accepts digit keys, number pad codes and direct text entry without doubling or leaking digits', async ({
  page,
}) => {
  await empty(page)
  await cell(page, 3, 3).click()
  await page.keyboard.press('Numpad1')
  await page.keyboard.press('Numpad9')
  await expect(cell(page, 3, 3)).toHaveText('19')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.insertText('8')
  await expect(cell(page, 3, 4)).toHaveText('8')
  await page.keyboard.insertText('12')
  await expect(cell(page, 3, 4)).toHaveText('12')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.insertText('2')
  await page.keyboard.insertText('4')
  await expect(cell(page, 4, 4)).toHaveText('24')
  await page.keyboard.press('Control+z')
  await expect(cell(page, 4, 4)).toHaveText('')
  await page.keyboard.press('Control+Shift+z')
  await expect(cell(page, 4, 4)).toHaveText('24')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('1')
  await expect(cell(page, 4, 5)).toHaveText('1')
  await hit(page, 'Expand tab editor')
  await page.keyboard.press('3')
  await expect(cell(page, 4, 5)).toHaveText('3')
  await page.getByRole('dialog').getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(cell(page, 4, 5)).toHaveText('1')
  await page.keyboard.press('4')
  await expect(cell(page, 4, 5)).toHaveText('4')
  await cell(page, 2, 16).click()
  await page.keyboard.insertText('16')
  await expect(cell(page, 2, 16)).toHaveText('16')
  await page.keyboard.press('Backspace')
  await expect(cell(page, 2, 16)).toHaveText('')
  await page.keyboard.press('Numpad0')
  await expect(cell(page, 2, 16)).toHaveText('0')
  await hit(page, 'Close')
  await hit(page, 'Add Tab Editor')
  await page.keyboard.type('21')
  await expect(cell(page, 1, 1).last()).toHaveText('21')
  await expect(cell(page, 1, 1).first()).toHaveText('')
  await cell(page, 6, 2).first().click()
  await page.keyboard.type('14')
  await expect(cell(page, 6, 2).first()).toHaveText('14')
  await expect(cell(page, 6, 2).last()).toHaveText('')
})

test('changes string counts without losing frets, accepts keyboard chords and restores hidden rows', async ({
  page,
}) => {
  await hit(page, 'Add Tab Editor')
  await expect(page.locator('.tab-string')).toHaveCount(6)
  await page.screenshot({ path: '.artifacts/tab-starter.png' })
  await cell(page, 6, 1).click()
  await page.keyboard.type('12')
  await expect(cell(page, 6, 1)).toHaveText('12')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('0')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('x')
  await expect(cell(page, 5, 2)).toHaveText('x')
  await page.keyboard.press('Delete')
  await expect(cell(page, 5, 2)).toHaveText('')
  await page.keyboard.press('Control+z')
  await expect(cell(page, 5, 2)).toHaveText('x')
  await hit(page, '5 strings')
  await expect(page.locator('.tab-string')).toHaveCount(5)
  await expect(button(page, 'Play open string 5, B0')).toBeVisible()
  await expect(cell(page, 5, 1)).toHaveText('0')
  await hit(page, '4 strings')
  await expect(page.locator('.tab-string')).toHaveCount(4)
  await expect(button(page, 'Play open string 4, E1')).toBeVisible()
  await cell(page, 4, 3).click()
  await hit(page, 'Show frets 12 to 24')
  await hit(page, 'Fret 24')
  await expect(cell(page, 4, 3)).toHaveText('24')
  const doc = await saved(page)
  expect(tab(doc).strings).toBe(4)
  await page.reload()
  await expect(button(page, '4 strings')).toHaveAttribute('aria-pressed', 'true')
  await hit(page, '6 strings')
  await expect(cell(page, 6, 1)).toHaveText('12')
  await expect(cell(page, 5, 2)).toHaveText('x')
  await expect(cell(page, 4, 3)).toHaveText('24')
  await cell(page, 6, 1).click({ button: 'right' })
  await expect(cell(page, 6, 1)).toHaveText('')
  await hit(page, 'Undo')
  await expect(cell(page, 6, 1)).toHaveText('12')
})

test('edits multiple measures, tunes each mode independently and exports aligned text', async ({ page }) => {
  await empty(page)
  for (const [r, c, fret] of [
    [6, 1, 0],
    [5, 1, 2],
    [4, 3, 2],
    [3, 5, 0],
    [2, 7, 3],
    [1, 8, 0],
    [6, 9, 3],
    [3, 11, 4],
    [2, 13, 5],
    [1, 15, 12],
  ]) {
    await cell(page, r, c).click()
    await page.keyboard.type(String(fret))
  }
  await hit(page, 'Tab tuning')
  await hit(page, 'Drop D')
  await hit(page, 'Apply tuning')
  await expect(button(page, 'Play open string 6, D2')).toBeVisible()
  await hit(page, '4 strings')
  await hit(page, 'Tab tuning')
  await hit(page, 'Ukulele')
  await hit(page, 'Increase string 2 pitch')
  await hit(page, 'Apply tuning')
  await expect(button(page, 'Play open string 2, F4')).toBeVisible()
  await hit(page, '6 strings')
  await expect(button(page, 'Play open string 6, D2')).toBeVisible()
  await hit(page, 'Tab Editor menu')
  await hit(page, 'Duplicate bar')
  await expect(cell(page, 1, 15)).toHaveText('12')
  await cell(page, 1, 15).click()
  await hit(page, 'Fret 8')
  await hit(page, 'Previous bar')
  await expect(cell(page, 1, 15)).toHaveText('12')
  await hit(page, 'Add 4-Track Recorder')
  await hit(page, 'Tab Editor output')
  await hit(page, 'Track 1 input')
  await expect(button(page, 'Disarm track 1')).toBeVisible()
  await expect(page.locator('.clip.tab rect')).toHaveCount(40)
  await page.screenshot({ path: '.artifacts/tab-board.png' })
  await hit(page, 'Expand tab editor')
  await expect(page.getByRole('dialog', { name: 'Tab Editor' })).toBeVisible()
  await page.screenshot({ path: '.artifacts/tab-large.png' })
  await hit(page, 'Add bar')
  await expect(cell(page, 1, 15)).toHaveText('')
  await hit(page, 'Close')
  await hit(page, 'Tab Editor menu')
  await hit(page, 'Delete bar')
  await hit(page, 'Tab Editor menu')
  const file = page.waitForEvent('download')
  await hit(page, 'Download tab')
  const rows = (await readFile(await (await file).path(), 'utf8')).trimEnd().split('\n')
  expect(rows).toHaveLength(6)
  expect(new Set(rows.map((r) => r.length)).size).toBe(1)
  expect(rows[5]).toMatch(/^D\|0--/)
  expect(rows[0]).toContain('12-')
  expect(rows[0]).toContain('8--')
  expect(tab(await saved(page)).measures).toHaveLength(2)
})

test('previews pasted tab, rejects broken rows and applies the whole riff in one undoable edit', async ({
  page,
}) => {
  await empty(page)
  await cell(page, 6, 1).click()
  await hit(page, 'Fret 8')
  const text = 'G|--------|---7----|\nD|----5---|--------|\nA|--3-----|--x-----|\nE|0-------|0----12-|'
  const textarea = page.getByRole('textbox', { name: 'Tab text' })
  await hit(page, 'Tab Editor menu')
  await hit(page, 'Edit as text…')
  await expect(textarea).toHaveValue(/E\|8--/)
  await textarea.fill(text.slice(0, -2))
  await expect(page.getByRole('alert')).toContainText('width')
  await expect(button(page, 'Apply tab')).toBeDisabled()
  await hit(page, 'Cancel')
  await expect(cell(page, 6, 1)).toHaveText('8')
  await cell(page, 1, 1).click()
  await cell(page, 1, 1).evaluate((el, value) => {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => value } })
    el.dispatchEvent(event)
  }, text)
  await expect(textarea).toHaveValue(text)
  await expect(page.locator('#tab-text-status')).toContainText('4 strings · Bass · 2 bars')
  await page.screenshot({ path: '.artifacts/tab-text.png' })
  await hit(page, 'Apply tab')
  await expect(page.locator('.tab-string')).toHaveCount(4)
  await expect(cell(page, 3, 5)).toHaveText('3')
  await expect(cell(page, 2, 9)).toHaveText('5')
  await hit(page, 'Next bar')
  await expect(cell(page, 4, 11)).toHaveText('12')
  await expect(cell(page, 3, 5)).toHaveText('x')
  await hit(page, 'Undo')
  await expect(cell(page, 6, 1)).toHaveText('8')
  await hit(page, 'Redo')
  await hit(page, 'Expand tab editor')
  await hit(page, 'Edit as text…')
  await textarea.fill('G|----|\nD|----|\nA|----|\nE|----|\nB|0-x-|')
  await hit(page, 'Apply tab')
  await expect(cell(page, 5, 1)).toHaveText('0')
  await expect(cell(page, 5, 9)).toHaveText('x')
  await hit(page, 'Close')
  const m = tab(await saved(page))
  expect(m.strings).toBe(5)
  expect(m.measures).toHaveLength(1)
  expect(m.measures[0][5][0]).toBe(8)
})

test('records a tab through clock and recorder cables as independent MIDI and renders a non-silent mix', async ({
  page,
}) => {
  await empty(page)
  await hit(page, '5 strings')
  await cell(page, 5, 1).click()
  await hit(page, 'Fret 0')
  await cell(page, 5, 3).click()
  await hit(page, 'Damp string')
  await cell(page, 4, 5).click()
  await hit(page, 'Fret 5')
  await cell(page, 3, 5).click()
  await hit(page, 'Fret 7')
  await hit(page, 'Tab Editor menu')
  const phraseFile = page.waitForEvent('download')
  await hit(page, 'Export MIDI')
  const phrase = await readFile(await (await phraseFile).path())
  // Three attacks, exported once even though the project has four bars.
  expect([...phrase].filter((byte, i) => byte === 0x90 && [23, 33, 40].includes(phrase[i + 1]))).toHaveLength(
    3,
  )
  // Two beats of rest from the final note-off to the end of the bar.
  expect([...phrase.subarray(-5)]).toEqual([0x87, 0x40, 0xff, 0x2f, 0])
  const mix = async () => {
    await hit(page, 'Project menu')
    const out = page.waitForEvent('download')
    await hit(page, 'Export mix as WAV')
    const b = await readFile(await (await out).path())
    let peak = 0
    for (let i = 44; i < b.length; i += 4) peak = Math.max(peak, Math.abs(b.readInt16LE(i)))
    return peak
  }
  expect(await mix()).toBeGreaterThan(1500)
  await hit(page, 'Add 4-Track Recorder')
  await hit(page, 'Track 2 settings')
  await hit(page, 'Tab Editor')
  await hit(page, 'Loop length')
  await hit(page, '1 bar')
  await hit(page, 'Add Clock')
  await hit(page, 'Double speed')
  await hit(page, 'Clock output')
  await hit(page, 'Tab Editor clock input')
  await expect(page.locator('g.cable')).toHaveCount(2)
  await expect(page.locator('.clip.tab rect')).toHaveCount(6)
  await hit(page, 'Mute track 2')
  expect(await mix()).toBe(0)
  await hit(page, 'Mute track 2')
  await hit(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await expect(button(page, '4 strings')).toBeDisabled()
  await expect(page.locator('.tab-cell.now')).toHaveCount(5)
  await expect(button(page, 'Record')).toBeVisible()
  const before = await saved(page)
  const recorder = before.modules.find((m) => m.kind === 'recorder')!
  const clip = recorder.tracks[1].clip
  if (clip?.kind !== 'synth') throw new Error('Expected a MIDI take')
  expect(clip.notes.map((n) => n.key)).toEqual([23, 40, 33, 23, 40, 33])
  expect(clip.notes.map((n) => n.at)).toEqual([0, 0.5, 0.5, 2, 2.5, 2.5])
  expect(clip.notes[0].length).toBe(0.25)
  await hit(page, 'Tab Editor menu')
  await hit(page, 'Clear bar')
  await hit(page, 'Normal speed')
  await hit(page, 'Tab Editor menu')
  await hit(page, 'Remove')
  await saved(page)
  await page.reload()
  await expect(page.locator('.clip.tab rect')).toHaveCount(6)
  expect(await mix()).toBeGreaterThan(1500)
  await hit(page, 'Track 2 clip options')
  const downloaded = page.waitForEvent('download')
  await hit(page, 'Export MIDI')
  const bytes = await readFile(await (await downloaded).path())
  expect(bytes.includes(Buffer.from([0x90, 23, 109]))).toBeTruthy()
  await hit(page, 'Track 2 clip options')
  await hit(page, 'Edit piano roll')
  await expect(page.locator('.edit-events .event')).toHaveCount(6)
  await hit(page, 'Cancel')
})

test('saves position, note attachments and only the selected string count in plain-text export', async ({
  page,
}) => {
  await empty(page)
  const heading = page.getByRole('heading', { name: 'Tab Editor' })
  const pos = (await heading.boundingBox())!
  await page.mouse.move(pos.x + 4, pos.y + 6)
  await page.mouse.down()
  await page.mouse.move(pos.x - 66, pos.y + 41, { steps: 8 })
  await page.mouse.up()
  await cell(page, 6, 1).click()
  await hit(page, 'Fret 7')
  await hit(page, '4 strings')
  await cell(page, 3, 7).click()
  await hit(page, 'Fret 0')
  await hit(page, 'Add Notepad')
  await hit(page, 'Notepad attachment')
  await hit(page, 'Attach note to Tab Editor')
  await hit(page, 'Tab Editor menu')
  const f = page.waitForEvent('download')
  await hit(page, 'Download tab')
  const data = await readFile(await (await f).path(), 'utf8')
  expect(data.trim().split('\n')).toHaveLength(4)
  expect(data).not.toContain('7')
  const original = await saved(page)
  const address = page.url()
  await hit(page, 'Project menu')
  const file = page.waitForEvent('download')
  await hit(page, 'Download project')
  const backup = await readFile(await (await file).path())
  await hit(page, 'Project menu')
  const chooser = page.waitForEvent('filechooser')
  await hit(page, 'Import project…')
  await (
    await chooser
  ).setFiles({ name: 'tab.patchpad', mimeType: 'application/octet-stream', buffer: backup })
  await expect(page).not.toHaveURL(address)
  await expect(page.locator('.cable.attachment')).toHaveCount(1)
  expect(await saved(page)).toEqual(original)
  await hit(page, '6 strings')
  await expect(cell(page, 6, 1)).toHaveText('7')
})

test.describe('touch tab editor', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('edits from the pad on mobile and stays inside the viewport', async ({ page }) => {
    const tap = (name: string) => button(page, name).tap({ timeout: 5000 })
    await tap('Add Tab Editor')
    await expect(page.locator('section.tab')).toBeInViewport({ ratio: 0.9 })
    await tap('4 strings')
    await cell(page, 4, 1).tap()
    const field = cell(page, 4, 1).locator('input')
    await expect(field).toBeFocused()
    await expect(field).toHaveAttribute('inputmode', 'numeric')
    await page.keyboard.insertText('12')
    await expect(cell(page, 4, 1)).toHaveText('12')
    await tap('Fret 3')
    await expect(cell(page, 4, 1)).toHaveText('3')
    await cell(page, 3, 3).tap()
    await tap('Fret 5')
    await cell(page, 2, 5).tap()
    await tap('Fret 7')
    await page.screenshot({ path: '.artifacts/tab-phone.png' })
    await tap('Expand tab editor')
    const modal = page.getByRole('dialog', { name: 'Tab Editor' })
    await modal.getByRole('button', { name: '5 strings' }).tap()
    await cell(page, 5, 16).tap()
    await tap('Show frets 12 to 24')
    await tap('Fret 19')
    await expect(cell(page, 5, 16)).toHaveText('19')
    await page.screenshot({ path: '.artifacts/tab-phone-expanded.png' })
    expect(await modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
    await tap('Tab tuning')
    await tap('High C bass')
    await tap('Apply tuning')
    await tap('Close')
    expect(tab(await saved(page)).strings).toBe(5)
    await page.reload()
    await expect(cell(page, 5, 16)).toHaveText('19')
  })
})

test('keeps the six module buttons clear of the other controls across breakpoints', async ({ page }) => {
  const issues: string[] = []
  for (const [width, height] of [
    [320, 640],
    [375, 812],
    [390, 844],
    [760, 520],
    [768, 1024],
    [800, 600],
    [846, 700],
    [910, 650],
    [911, 650],
    [960, 700],
    [1041, 730],
    [1091, 750],
    [1110, 680],
    [1160, 830],
    [1171, 790],
    [1280, 720],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const collisions = await page.locator('.dock').evaluate((e) => {
      const dock = e.getBoundingClientRect()
      const overlaps = [...document.querySelectorAll('.board-tools .tool-box, .help')]
        .filter((el) => {
          const r = el.getBoundingClientRect()
          return r.right > dock.left && r.left < dock.right && r.top < dock.bottom && r.bottom > dock.top
        })
        .map((el) => el.className)
      if (dock.left < 0 || dock.right > innerWidth) overlaps.push('viewport')
      for (const b of e.querySelectorAll('.add'))
        if (b.scrollWidth > b.clientWidth + 1) overlaps.push(b.getAttribute('aria-label')!)
      return overlaps
    })
    if (collisions.length) issues.push(width + ' ' + collisions.join(','))
  }
  expect(issues).toEqual([])
})
