import { test, expect, type Page, type Locator } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { encodeWave } from '../src/audio/codec'
import type { Project, RecorderModule } from '../shared/model'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const click = (page: Page, name: string) => button(page, name).click({ timeout: 4000 })
const saved = async (page: Page) => expect(button(page, 'Saved')).toBeVisible()
const state = async (page: Page): Promise<Project> => {
  await saved(page)
  return (await (await page.request.get('/api/projects/' + page.url().split('/').pop())).json()).project
}
const recorder = (project: Project) => project.modules.find((m) => m.kind === 'recorder') as RecorderModule
async function center(el: Locator) {
  const box = (await el.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 10 })
  await page.mouse.up()
}
async function visit(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'MIDI Synth' })).toBeVisible()
  await expect(page).toHaveURL(/\/p\/[a-z\d-]{36}$/)
  await page.evaluate(() => document.fonts.ready)
}

const messages = new Map<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text())
  })
  messages.set(page, errors)
  await visit(page)
})
test.afterEach(async ({ page }) => {
  expect(messages.get(page)).toEqual([])
  messages.delete(page)
})

test('patches by dragging and tapping, monitors, records MIDI and replays from the same URL in a clean browser', async ({
  page,
  browser,
}) => {
  const initial = await state(page)
  await click(page, 'Disarm track 1')
  await drag(
    page,
    await center(button(page, 'MIDI Synth output')),
    await center(button(page, 'Track 3 input')),
  )
  await expect(button(page, 'Disarm track 3')).toBeVisible()
  await expect(page.locator('g.cable')).toHaveCount(3)
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await page.keyboard.down('a')
  await page.keyboard.down('d')
  await page.waitForTimeout(210)
  await page.keyboard.up('d')
  await page.keyboard.up('a')
  const key = await center(button(page, 'Play C4'))
  await page.mouse.move(key.x, key.y + 12)
  await page.mouse.down()
  await page.waitForTimeout(140)
  await page.mouse.up()
  await page.screenshot({ path: '.artifacts/recording.png' })
  await click(page, 'Stop')
  await expect(page.locator('.track-line').nth(2).locator('.clip-roll rect')).toHaveCount(3)
  const tracks = recorder(await state(page)).tracks
  expect(tracks[2].source).toBe(initial.modules[0].id)
  expect(tracks[2].clip?.kind).toBe('synth')
  if (tracks[2].clip?.kind === 'synth') {
    expect(tracks[2].clip.notes.map((n) => n.key)).toEqual(expect.arrayContaining([48, 52, 60]))
    for (const note of tracks[2].clip.notes) expect(note.length).toBeGreaterThan(0.12)
  }
  await click(page, 'Track 3 clip options')
  const download = page.waitForEvent('download')
  await click(page, 'Export MIDI')
  const midi = await readFile(await (await download).path())
  expect(midi.toString('ascii', 0, 4)).toBe('MThd')
  const other = await browser.newPage()
  try {
    await other.goto(page.url())
    await expect(other.locator('.track-line').nth(2).locator('.clip-roll rect')).toHaveCount(3)
    await click(other, 'Play')
    await expect(other.locator('.keyboard .pressed').first()).toBeVisible()
    await expect(other.locator('output')).not.toHaveText('00:00.00')
    await click(other, 'Pause')
    await click(other, 'Stop')
    await expect(other.locator('output')).toHaveText('00:00.00')
    await click(other, 'Track 4 input')
    await click(other, 'Drum Machine output')
    await expect(button(other, 'Disarm track 4')).toBeVisible()
    await click(other, 'Track 4 settings')
    await click(other, 'Disconnect input')
    await expect(button(other, 'Arm track 4')).toBeVisible()
  } finally {
    await other.close()
  }
})

test('moves and pans, repatches, edits notes, and restores positions after reload', async ({ page }) => {
  const url = page.url()
  const title = page.getByRole('heading', { name: 'MIDI Synth' })
  const first = await center(title)
  const before = await page.locator('path.wire-core').first().getAttribute('d')
  await drag(page, first, { x: first.x + 92, y: first.y + 31 })
  await expect(page.locator('path.wire-core').first()).not.toHaveAttribute('d', before!)
  const next = await center(title)
  expect(next.x - first.x).toBeCloseTo(92, 0)
  await page.getByRole('textbox', { name: 'Notepad text' }).fill('Idea for tomorrow\nAm7 Dm7 G7 Cmaj7')
  await click(page, 'Notepad menu')
  await click(page, 'Handwriting')
  await click(page, 'Note color')
  await click(page, 'mint')
  const firstCable = page.locator('.wire-hit').first()
  const mid = await firstCable.evaluate((el: SVGPathElement) => {
    const point = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM()!)
    return { x: point.x, y: point.y }
  })
  await page.mouse.click(mid.x, mid.y)
  await expect(page.locator('.cable')).toHaveCount(1)
  await click(page, 'Undo')
  await expect(page.locator('.cable')).toHaveCount(2)
  await click(page, 'Zoom in')
  await expect(page.locator('.percent')).toHaveText('116%')
  const start = await center(title)
  await drag(page, { x: 70, y: 190 }, { x: 148, y: 270 })
  expect((await center(title)).y - start.y).toBeCloseTo(80, 0)
  await click(page, 'Fit to screen')
  const p = await state(page)
  expect(p.modules[0].x).toBe(126)
  expect(p.modules[0].y).toBe(31)
  await page.reload()
  await expect(page).toHaveURL(url)
  await expect(page.locator('.cable')).toHaveCount(2)
  await expect(page.locator('.note.mint textarea')).toHaveValue('Idea for tomorrow\nAm7 Dm7 G7 Cmaj7')
  await expect(page.locator('.note textarea')).not.toHaveClass(/handwriting/)
})

test('builds a blank project, edits controls, routes modules and keeps undo history', async ({ page }) => {
  const url = page.url()
  await click(page, 'Project menu')
  await click(page, 'New blank project')
  await expect(page.getByText('Start a new patch')).toBeVisible()
  expect(page.url()).not.toBe(url)
  await click(page, 'Add MIDI Synth')
  await click(page, 'Add 4-Track Recorder')
  await click(page, 'Track 1 settings')
  await click(page, 'MIDI Synth')
  await expect(page.locator('g.cable')).toHaveCount(1)
  await click(page, 'Waveform')
  await click(page, 'Triangle')
  await click(page, 'Increase octave')
  await click(page, 'Arpeggiator')
  await click(page, 'Toggle key bindings')
  const attack = page.getByRole('slider', { name: 'Attack' })
  const at = await center(attack)
  await drag(page, at, { x: at.x + 40, y: at.y - 10 })
  await expect(attack).toHaveAttribute('aria-valuenow', '52')
  const dock = await center(button(page, 'Add Clock'))
  await drag(page, dock, { x: 1080, y: 720 })
  await expect(page.getByRole('heading', { name: 'Clock' })).toBeVisible()
  await click(page, 'Increase tempo')
  await expect(button(page, 'Tempo')).toContainText('109')
  await click(page, 'Add Notepad')
  await page.getByRole('textbox', { name: 'Notepad text' }).fill('Second project')
  await click(page, 'Notepad menu')
  await click(page, 'Duplicate')
  await expect(page.locator('.note')).toHaveCount(2)
  await click(page, 'Notepad copy menu')
  await click(page, 'Remove')
  await expect(page.locator('.note')).toHaveCount(1)
  await click(page, 'Undo')
  await expect(page.locator('.note')).toHaveCount(2)
  await click(page, 'Redo')
  await expect(page.locator('.note')).toHaveCount(1)
  await click(page, 'Project menu')
  await click(page, 'Rename project')
  await page.getByRole('textbox', { name: 'Project name' }).fill('Verse 2')
  await click(page, 'Rename')
  await expect(button(page, 'Project menu')).toHaveText('Verse 2')
  const project = await state(page)
  expect(project.title).toBe('Verse 2')
  expect(project.modules).toHaveLength(4)
  expect(project.modules[0]).toMatchObject({
    kind: 'synth',
    octave: 4,
    arp: true,
    patch: { wave: 'triangle' },
  })
  await click(page, 'Project menu')
  await click(page, 'Midnight Loop')
  await expect(page).toHaveURL(url)
})

test('records a microphone into a named eighth track, stores real samples, reloads and exports a non-silent solo mix', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'The simulated microphone is configured for Chromium only.')
  await click(page, 'Disarm track 1')
  for (let i = 0; i < 4; i++) await click(page, 'Add track')
  await click(page, 'Track 8 settings')
  await click(page, 'Rename track')
  await page.getByLabel('Track title').fill('Live room')
  await click(page, 'Rename')
  await click(page, 'Track 8 settings')
  await click(page, 'Audio devices…')
  await expect(page.getByRole('dialog')).toContainText('Live room')
  await click(page, 'Use on track 8')
  await expect(button(page, 'Disarm track 8')).toBeVisible()
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await page.waitForTimeout(910)
  await click(page, 'Stop recording')
  await expect(page.locator('.clip.audio')).toHaveCount(1)
  const original = recorder(await state(page))
  const clip = original.tracks[7].clip
  expect(clip?.kind).toBe('audio')
  if (clip?.kind !== 'audio') throw new Error('Missing microphone clip')
  expect(clip.duration).toBeGreaterThan(0.58)
  expect(Math.max(...clip.peaks)).toBeGreaterThan(0.01)
  await page.reload()
  await expect(page.locator('.clip.audio')).toHaveCount(1)
  await expect(button(page, 'Track 8 settings')).toHaveText('Live room')
  await click(page, 'Solo track 8')
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await expect(page.locator('output')).not.toHaveText('00:00.00')
  await click(page, 'Stop')
  await click(page, 'Project menu')
  const mix = page.waitForEvent('download')
  await click(page, 'Export mix as WAV')
  const bytes = await readFile(await (await mix).path())
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
  expect(bytes.readUInt16LE(22)).toBe(2)
  expect(bytes.readUInt32LE(24)).toBe(44100)
  expect(bytes.length).toBeGreaterThan(1_500_000)
  const levels = [0, 0]
  for (let i = 44; i < bytes.length; i += 4) {
    const index = i < 2 * 44100 * 4 ? 0 : 1
    levels[index] = Math.max(levels[index], Math.abs(bytes.readInt16LE(i)))
  }
  expect(levels[0]).toBeGreaterThan(200)
  expect(levels[1]).toBe(0)
  const previous = page.url()
  await click(page, 'Project menu')
  await click(page, 'Duplicate project')
  await expect(page).not.toHaveURL(previous)
  await expect(page.locator('.clip.audio')).toHaveCount(1)
  await click(page, 'Track 8 clip options')
  const audio = page.waitForEvent('download')
  await click(page, 'Download audio')
  const download = await audio
  expect(download.suggestedFilename()).toBe('Live room.wav')
  const mic = await readFile(await download.path())
  expect(mic.readUInt16LE(22)).toBe(1)
  await click(page, 'Track 8 clip options')
  await click(page, 'Clear clip')
  await expect(page.locator('.clip.audio')).toHaveCount(0)
  await click(page, 'Undo')
  await expect(page.locator('.clip.audio')).toHaveCount(1)
})

test('imports an existing audio file and restores all four independent tracks', async ({ page }) => {
  const data = Float32Array.from(
    { length: 44100 },
    (_, i) => 0.28 * Math.sin((440 * 2 * Math.PI * i) / 44100),
  )
  const buffer = Buffer.from(encodeWave([data], 44100))
  for (const track of [3, 4]) {
    await click(page, 'Add input to track ' + track)
    const chooser = page.waitForEvent('filechooser')
    await click(page, 'Import audio…')
    await (await chooser).setFiles({ name: 'Tone ' + track + '.wav', mimeType: 'audio/wav', buffer })
    await expect(page.locator('.clip.audio')).toHaveCount(track - 2)
  }
  const tracks = recorder(await state(page)).tracks
  expect(tracks[2].clip).toMatchObject({ title: 'Tone 3.wav', duration: 1 })
  expect(tracks[3].clip).toMatchObject({ title: 'Tone 4.wav', duration: 1 })
  await page.reload()
  await expect(page.locator('.clip.audio')).toHaveCount(2)
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await click(page, 'Stop')
})

test('paints and undoes a drum gesture, captures one synchronized pass with the synth arpeggiator', async ({
  page,
}) => {
  await click(page, 'Drum Machine menu')
  await click(page, 'Clear pattern')
  await drag(page, await center(button(page, 'Kick step 1')), await center(button(page, 'Kick step 4')))
  await expect(page.locator('.pad.on')).toHaveCount(4)
  await click(page, 'Undo')
  await expect(page.locator('.pad.on')).toHaveCount(0)
  await click(page, 'Redo')
  await expect(page.locator('.pad.on')).toHaveCount(4)
  await click(page, 'Drum kit')
  await click(page, 'Analog kit')
  await click(page, 'Tempo')
  await page.getByLabel('Tempo in BPM').fill('180')
  await page.getByLabel('Tempo in BPM').press('Enter')
  await page.keyboard.press('Escape')
  await expect(button(page, 'Tempo')).toContainText('180')
  await click(page, 'Loop length')
  await click(page, '1 bar')
  await click(page, 'Track 1 clip options')
  await click(page, 'Clear clip')
  await click(page, 'Arpeggiator')
  await click(page, 'Arm track 2')
  await click(page, 'Metronome')
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await page.keyboard.down('a')
  await page.keyboard.down('j')
  await expect(button(page, 'Record')).toBeVisible({ timeout: 3000 })
  await page.keyboard.up('a')
  await page.keyboard.up('j')
  const take = await state(page)
  const [first, second] = recorder(take).tracks
  expect(take.tempo).toBe(180)
  expect(take.click).toBe(true)
  expect(take.bars).toBe(1)
  expect(first.clip?.kind).toBe('synth')
  if (first.clip?.kind === 'synth') {
    expect(first.clip.notes.length).toBeGreaterThanOrEqual(5)
    expect(new Set(first.clip.notes.map((note) => note.key)).size).toBe(2)
    for (const note of first.clip.notes) expect(note.at * 2).toBeCloseTo(Math.round(note.at * 2), 4)
  }
  expect(second.clip).toMatchObject({ kind: 'drums', kit: 'Analog' })
  if (second.clip?.kind === 'drums') {
    expect(second.clip.hits.map((h) => h.at)).toEqual([0, 0.28, 0.5, 0.78])
  }
  await click(page, 'Kick step 1')
  const after = recorder(await state(page)).tracks[1]
  expect(after.clip).toEqual(second.clip)
  await click(page, 'Track 2 clip options')
  await click(page, 'Clear clip')
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await page.waitForTimeout(1600)
  await expect(button(page, 'Pause')).toBeVisible()
  await click(page, 'Loop playback')
  await expect(button(page, 'Play')).toBeVisible({ timeout: 2200 })
})

test('conflicting editors can save their own copy without replacing someone else’s project', async ({
  page,
  browser,
}) => {
  const other = await browser.newPage()
  const url = page.url()
  try {
    await other.goto(url)
    const field = other.getByRole('textbox', { name: 'Notepad text' })
    await expect(field).toBeVisible()
    await page.locator('textarea').fill('Saved first')
    await saved(page)
    await field.fill('Saved second')
    await expect(other.getByRole('dialog', { name: 'This project changed elsewhere' })).toBeVisible()
    await click(other, 'Save a copy')
    await expect(other).not.toHaveURL(url)
    await expect(field).toHaveValue('Saved second')
    await page.reload()
    await expect(page.locator('textarea')).toHaveValue('Saved first')
  } finally {
    await other.close()
  }
})

test('recovers unsent edits after going offline and retries on reconnect', async ({ page, context }) => {
  const note = page.locator('textarea')
  const failed = page.waitForEvent(
    'requestfailed',
    (req) => req.method() === 'PUT' && req.url().includes('/api/projects/'),
  )
  await context.setOffline(true)
  await note.fill('Offline sketch')
  await expect(button(page, 'Unsaved')).toBeVisible()
  await failed
  await context.setOffline(false)
  await saved(page)
  await page.reload()
  await expect(note).toHaveValue('Offline sketch')
  const expected = messages.get(page)!
  expect(
    expected.every(
      (message) =>
        message.includes('ERR_INTERNET_DISCONNECTED') ||
        message === 'Failed to load resource: WebKit encountered an internal error',
    ),
  ).toBe(true)
  expected.length = 0
})

test('exports an audible mix, honors mute, and copies the exact project URL', async ({
  page,
  context,
  browserName,
}) => {
  const result = async () => {
    await click(page, 'Project menu')
    const file = page.waitForEvent('download')
    await click(page, 'Export mix as WAV')
    const bytes = await readFile(await (await file).path())
    let sum = 0
    for (let i = 44; i < bytes.length; i += 4) sum += Math.pow(bytes.readInt16LE(i) / 32768, 2)
    return Math.sqrt(sum / ((bytes.length - 44) / 4))
  }
  const all = await result()
  expect(all).toBeGreaterThan(0.02)
  await click(page, 'Mute track 2')
  const synth = await result()
  expect(synth).toBeGreaterThan(0.02)
  expect(synth).toBeLessThan(all)
  await click(page, 'Mute track 1')
  expect(await result()).toBe(0)
  if (browserName !== 'chromium') return
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await click(page, 'Copy project link')
  await expect(button(page, 'Copy project link')).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
})

test.describe('small touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('taps sockets to patch, plays a key and returns to the free canvas', async ({ page }) => {
    await expect(page.locator('.stacked')).toBeVisible()
    await button(page, 'MIDI Synth output').tap()
    await expect(page.getByText('Choose a track input')).toBeVisible()
    await button(page, 'Track 4 input').tap()
    await expect(button(page, 'Disarm track 4')).toBeVisible()
    await button(page, 'Play C3').tap()
    await button(page, 'Kick step 2').tap()
    await expect(button(page, 'Kick step 2')).toHaveAttribute('aria-pressed', 'true')
    await button(page, 'Free canvas').tap()
    await expect(page.locator('.world')).toHaveCount(1)
    await expect(page.locator('.cable')).toHaveCount(3)
    await button(page, 'Zoom in').tap()
    await button(page, 'Stack modules').tap()
    await button(page, 'Add Notepad').tap()
    await expect(page.locator('.note')).toHaveCount(2)
    const second = page.locator('.note').last()
    await expect(second).toBeInViewport({ ratio: 0.9 })
    await second.locator('textarea').fill('From my phone')
    await saved(page)
    await page.reload()
    await expect(second.locator('textarea')).toHaveValue('From my phone')
  })
})

test('draws and erases persistent annotations in board coordinates', async ({ page }) => {
  await click(page, 'Draw (Shift+D)')
  await click(page, 'Violet ink')
  await drag(page, { x: 190, y: 460 }, { x: 590, y: 447 })
  await expect(page.locator('[data-stroke]')).toHaveCount(1)
  await click(page, 'Use thick line')
  await drag(page, { x: 990, y: 144 }, { x: 1070, y: 149 })
  await expect(page.locator('[data-stroke]')).toHaveCount(2)
  const sketch = (await state(page)).strokes
  expect(sketch[0].size).toBe(2.5)
  expect(sketch[1].size).toBe(5)
  await page.reload()
  await expect(page.locator('[data-stroke]')).toHaveCount(2)
  await click(page, 'Draw (Shift+D)')
  await click(page, 'Eraser')
  const path = page.locator('g[data-stroke] path').first()
  const midpoint = await path.evaluate((el: SVGPathElement) => {
    const p = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM()!)
    return { x: p.x, y: p.y }
  })
  await page.mouse.click(midpoint.x, midpoint.y)
  await expect(page.locator('[data-stroke]')).toHaveCount(1)
  await click(page, 'Undo')
  await expect(page.locator('[data-stroke]')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(button(page, 'Draw (Shift+D)')).toHaveAttribute('aria-pressed', 'false')
})

test('edits MIDI in a draft, previews the arrangement, then applies or cancels as a single step', async ({
  page,
}) => {
  const open = async () => {
    await click(page, 'Track 1 clip options')
    await click(page, 'Edit piano roll')
    await expect(page.getByRole('dialog', { name: 'Piano roll' })).toBeVisible()
  }
  const noteCount = page.locator('.edit-events .event')
  await open()
  await expect(noteCount).toHaveCount(28)
  await page.screenshot({ path: '.artifacts/piano.png' })
  const cells = page.locator('.cells[data-key="58"]')
  await cells.click({ position: { x: 153, y: 9 } })
  await expect(noteCount).toHaveCount(29)
  await click(page, 'Undo note edit')
  await expect(noteCount).toHaveCount(28)
  await click(page, 'Redo note edit')
  await expect(noteCount).toHaveCount(29)
  await click(page, 'Cancel')
  await expect(page.locator('.clip-roll rect')).toHaveCount(28)
  await open()
  await cells.click({ position: { x: 153, y: 9 } })
  const last = page.locator('.edit-events .event').last()
  const pos = await center(last)
  await drag(page, pos, { x: pos.x + 60, y: pos.y - 18 })
  await expect(last).toHaveAttribute('aria-label', 'B3 note 29')
  const edge = await center(last.locator('.note-resize'))
  await drag(page, edge, { x: edge.x + 60, y: edge.y })
  await click(page, 'Quantize')
  await click(page, 'Play mix')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Stop', exact: true }).click()
  await click(page, 'Apply')
  await expect(page.locator('.clip-roll rect')).toHaveCount(29)
  const clip = recorder(await state(page)).tracks[0].clip
  if (clip?.kind !== 'synth') throw new Error('Expected a MIDI clip')
  expect(clip.notes.some((n) => n.key === 59 && n.length === 1.5)).toBeTruthy()
  await click(page, 'Undo')
  await expect(page.locator('.clip-roll rect')).toHaveCount(28)
})

test('moves a complete project to a new URL via a portable file without sharing server asset identifiers', async ({
  page,
}) => {
  const original = page.url()
  const wave = Float32Array.from({ length: 24000 }, (_, i) => Math.sin(i / 50) * 0.3)
  for (let i = 0; i < 4; i++) await click(page, 'Add track')
  await click(page, 'Track 8 settings')
  await click(page, 'Rename track')
  await page.getByLabel('Track title').fill('Room tone')
  await click(page, 'Rename')
  await click(page, 'Track 8 settings')
  const chooser = page.waitForEvent('filechooser')
  await click(page, 'Import audio…')
  await (
    await chooser
  ).setFiles({ name: 'idea.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeWave([wave], 48000)) })
  await expect(page.locator('.clip.audio')).toHaveCount(1)
  await page.locator('textarea').fill('Keep this idea')
  const before = await state(page)
  await click(page, 'Project menu')
  const file = page.waitForEvent('download')
  await click(page, 'Download project')
  const archive = await file
  expect(archive.suggestedFilename()).toBe('Midnight Loop.patchpad')
  const bytes = await readFile(await archive.path())
  expect(bytes.toString('ascii', 0, 11)).toBe('PATCHPAD/1\n')
  await click(page, 'Project menu')
  const restore = page.waitForEvent('filechooser')
  await click(page, 'Import project…')
  await (
    await restore
  ).setFiles({ name: 'project.patchpad', mimeType: 'application/octet-stream', buffer: bytes })
  await expect(page).not.toHaveURL(original)
  await expect(page.locator('textarea')).toHaveValue('Keep this idea')
  const after = await state(page)
  const a = recorder(before).tracks[7].clip
  const b = recorder(after).tracks[7].clip
  if (a?.kind !== 'audio' || b?.kind !== 'audio') throw new Error('Expected restored audio')
  await expect(button(page, 'Track 8 settings')).toHaveText('Room tone')
  expect(b.title).toBe('idea.wav')
  await click(page, 'Track 8 clip options')
  const audio = page.waitForEvent('download')
  await click(page, 'Download audio')
  expect((await audio).suggestedFilename()).toBe('Room tone.wav')
  expect(a.asset).not.toBe(b.asset)
  expect(a.peaks).toEqual(b.peaks)
  const wav = async (url: string, id: string) =>
    (await page.request.get('/api/projects/' + url.split('/').pop() + '/audio/' + id)).body()
  expect(await wav(page.url(), b.asset)).toEqual(await wav(original, a.asset))
  b.asset = a.asset
  expect(after).toEqual(before)
  await click(page, 'Project menu')
  const bad = page.waitForEvent('filechooser')
  await click(page, 'Import project…')
  await (
    await bad
  ).setFiles({
    name: 'broken.patchpad',
    mimeType: 'application/octet-stream',
    buffer: bytes.subarray(0, bytes.length - 10),
  })
  await expect(page.getByText('This file is incomplete or is not a Patchpad project.')).toBeVisible()
  await expect(page.locator('textarea')).toHaveValue('Keep this idea')
})

test('transport survives resizing the board and records optional MIDI keyboard input', async ({ page }) => {
  // Do not ask the operating system for MIDI devices during an automated test.
  await page.evaluate(() => {
    const port = { id: 'test-input', onmidimessage: null }
    const midi = { inputs: new Map([[port.id, port]]), onstatechange: null }
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => midi })
    Object.assign(window, { midiPort: port })
  })
  await click(page, 'MIDI Synth menu')
  await click(page, 'Connect MIDI keyboard')
  await expect(page.getByText('MIDI keyboard connected')).toBeVisible()
  const send = async (bytes: number[]) =>
    page.evaluate((data) => (window as any).midiPort.onmidimessage({ data }), bytes)
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await send([0x92, 64, 109])
  await page.waitForTimeout(160)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.stacked')).toBeVisible()
  await expect(button(page, 'Stop recording')).toBeVisible()
  await send([0x92, 64, 0])
  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(page.locator('.stacked')).toHaveCount(0)
  await send([0x90, 67, 70])
  await page.waitForTimeout(160)
  await send([0x80, 67, 0])
  await click(page, 'Stop')
  await expect(page.locator('.clip-roll rect')).toHaveCount(30)
  const take = recorder(await state(page)).tracks[0].clip
  if (take?.kind !== 'synth') throw new Error('Expected MIDI')
  expect(take.notes.some((n) => n.key === 64 && n.velocity === 109 / 127 && n.length > 0.15)).toBe(true)
  expect(take.notes.some((n) => n.key === 67 && n.velocity === 70 / 127 && n.length > 0.15)).toBe(true)
  await click(page, 'MIDI Synth menu')
  await click(page, 'Disconnect MIDI')
  expect(await page.evaluate(() => (window as any).midiPort.onmidimessage)).toBeNull()
})

test('only sends MIDI clock to an explicitly selected output and stops when disconnected', async ({
  page,
}) => {
  await page.evaluate(() => {
    const messages: number[][] = []
    const output = {
      id: 'out',
      name: 'Test sync',
      onstatechange: null,
      open: async () => {},
      close: async () => {},
      clear: () => {},
      send: (message: number[]) => messages.push(message),
    }
    Object.assign(window, { midiOut: messages })
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => ({ outputs: new Map([['out', output]]) }),
    })
  })
  const sent = async () => page.evaluate(() => (window as any).midiOut as number[][])
  await click(page, 'Add Clock')
  await click(page, 'Clock menu')
  await click(page, 'Send MIDI clock…')
  expect(await sent()).toHaveLength(0)
  await click(page, 'Test sync')
  await expect(button(page, 'Disconnect MIDI clock')).toBeVisible()
  expect(await sent()).toHaveLength(0)
  await click(page, 'Play Drum Machine')
  await expect(page.locator('.step-number.now')).toHaveCount(1)
  await expect(page.locator('.beat-lights .lit')).toHaveCount(0)
  await click(page, 'Stop 4-Track Recorder')
  expect(await sent()).toHaveLength(0)
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await page.waitForTimeout(370)
  await click(page, 'Stop')
  const messages = await sent()
  expect(messages[0]).toEqual([250])
  expect(messages.at(-1)).toEqual([252])
  expect(messages.filter((e) => e[0] === 248).length).toBeGreaterThan(10)
  await click(page, 'Clock output')
  await click(page, 'Drum Machine clock input')
  await click(page, 'Play 4-Track Recorder')
  await expect(page.locator('.beat-lights .lit')).toHaveCount(1)
  await click(page, 'Stop Drum Machine')
  const group = await sent()
  expect(group[messages.length]).toEqual([250])
  expect(group.at(-1)).toEqual([252])
  expect(group.slice(messages.length)).toContainEqual([248])
  await click(page, 'Disconnect MIDI clock')
  await click(page, 'Play')
  await expect(button(page, 'Pause')).toBeVisible()
  await click(page, 'Stop')
  expect(await sent()).toHaveLength(group.length)
})

test('recovers an edit immediately followed by a page reload', async ({ page }) => {
  const area = page.getByRole('textbox', { name: 'Notepad text' })
  for (let i = 0; i < 3; i++) {
    await area.fill('A quick thought ' + i)
    await page.reload()
    await expect(area).toHaveValue('A quick thought ' + i)
    await saved(page)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  const project = await state(page)
  expect(project.modules[3]).toMatchObject({ text: 'A quick thought 2' })
})

test('a silent microphone leaves the existing clip intact', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses a silent MediaStream fixture in Chromium.')
  await page.evaluate(() => {
    const ctx = new AudioContext()
    const destination = ctx.createMediaStreamDestination()
    const zero = ctx.createConstantSource()
    zero.offset.value = 0
    zero.connect(destination)
    zero.start()
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => destination.stream,
    })
  })
  await click(page, 'Track 1 settings')
  await click(page, 'Microphone')
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await page.waitForTimeout(415)
  await click(page, 'Stop recording')
  await expect(
    page.getByText('No microphone signal was captured. The previous take is unchanged.'),
  ).toBeVisible()
  await expect(page.locator('.clip-roll rect')).toHaveCount(28)
  expect(recorder(await state(page)).tracks[0].clip?.kind).toBe('synth')
})

test('clearing a playing audio clip silences its samples immediately and undo resumes it', async ({
  page,
}) => {
  await page.evaluate(() => {
    const original = AudioContext.prototype.createDynamicsCompressor
    AudioContext.prototype.createDynamicsCompressor = function () {
      const output = original.call(this)
      const meter = this.createAnalyser()
      meter.fftSize = 2048
      output.connect(meter)
      Object.assign(window, { mixMeter: meter })
      return output
    }
  })
  const level = async () =>
    page.evaluate(() => {
      const meter = (window as any).mixMeter as AnalyserNode
      const signal = new Float32Array(meter.fftSize)
      meter.getFloatTimeDomainData(signal)
      return Math.max(...signal.map(Math.abs))
    })
  await click(page, 'Loop length')
  await click(page, '1 bar')
  const tone = Float32Array.from({ length: 144000 }, (_, i) => 0.5 * Math.sin(i / 17))
  await click(page, 'Track 3 settings')
  const file = page.waitForEvent('filechooser')
  await click(page, 'Import audio…')
  await (
    await file
  ).setFiles({ name: 'long.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeWave([tone], 48000)) })
  await expect(page.locator('.clip.audio')).toHaveCount(1)
  await click(page, 'Solo track 3')
  await click(page, 'Play')
  await expect.poll(level).toBeGreaterThan(0.05)
  await click(page, 'Track 3 settings')
  await click(page, 'Clear clip')
  await expect(button(page, 'Pause')).toBeVisible()
  await expect.poll(level, { timeout: 1200 }).toBeLessThan(0.0001)
  await click(page, 'Undo')
  await expect.poll(level, { timeout: 1200 }).toBeGreaterThan(0.05)
  await click(page, 'Stop')
})

test('attaches a notepad to the recorder and preserves their offset when moving, detaching and undoing', async ({
  page,
}) => {
  const before = await state(page)
  await drag(
    page,
    await center(button(page, 'Notepad attachment')),
    await center(page.locator('.recorder h2')),
  )
  await expect(page.locator('.cable.attachment')).toHaveCount(1)
  const start = await center(page.locator('.recorder h2'))
  await drag(page, start, { x: start.x - 41, y: start.y + 37 })
  const moved = await state(page)
  const note = moved.modules.find((m) => m.kind === 'note')!
  const previous = before.modules.find((m) => m.kind === 'note')!
  expect(note.target).toBe(recorder(before).id)
  expect(note.x - previous.x).toBe(recorder(moved).x - recorder(before).x)
  expect(note.y - previous.y).toBe(recorder(moved).y - recorder(before).y)
  expect(note.y - previous.y).toBeGreaterThan(20)
  await page.reload()
  await expect(page.locator('.cable.attachment')).toHaveCount(1)
  await click(page, 'Notepad menu')
  await click(page, 'Detach from 4-Track Recorder')
  await expect(page.locator('.cable.attachment')).toHaveCount(0)
  await click(page, 'Undo')
  await expect(page.locator('.cable.attachment')).toHaveCount(1)
  await click(page, 'Notepad attachment')
  await click(page, 'Attach note to MIDI Synth')
  await expect(button(page, 'Disconnect Notepad from MIDI Synth')).toHaveCount(1)
  await click(page, 'MIDI Synth menu')
  await click(page, 'Remove')
  await expect(page.locator('.cable.attachment')).toHaveCount(0)
  await saved(page)
})

test('patches one clock to two instruments, records double speed, then changes rate without altering the take', async ({
  page,
}) => {
  await click(page, 'Add Clock')
  await drag(
    page,
    await center(button(page, 'Clock output')),
    await center(button(page, 'Drum Machine clock input')),
  )
  await click(page, 'MIDI Synth clock input')
  await click(page, 'Clock output')
  await click(page, 'Double speed')
  await click(page, 'Arpeggiator')
  await click(page, 'Loop length')
  await click(page, '1 bar')
  await click(page, 'Track 1 clip options')
  await click(page, 'Clear clip')
  await click(page, 'Arm track 2')
  await click(page, 'Notepad attachment')
  await click(page, 'Attach note to 4-Track Recorder')
  await saved(page)
  await page.reload()
  await expect(button(page, 'Double speed')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('g.cable')).toHaveCount(5)
  await page.screenshot({ path: '.artifacts/linked-board.png' })
  await click(page, 'Record')
  await expect(button(page, 'Stop recording')).toBeVisible()
  await page.keyboard.down('a')
  await page.keyboard.down('f')
  await expect(button(page, 'Record')).toBeVisible({ timeout: 4500 })
  await page.keyboard.up('a')
  await page.keyboard.up('f')
  const [lead, drums] = recorder(await state(page)).tracks
  expect(lead.clip?.kind).toBe('synth')
  if (lead.clip?.kind === 'synth') {
    expect(lead.clip.notes.length).toBeGreaterThanOrEqual(12)
    for (const n of lead.clip.notes) {
      expect(n.at * 4).toBeCloseTo(Math.round(n.at * 4), 4)
      expect(n.length).toBeCloseTo(0.175, 4)
    }
  }
  expect(drums.clip?.kind).toBe('drums')
  if (drums.clip?.kind === 'drums') {
    expect(drums.clip.hits.filter((h) => h.lane === 0).map((h) => h.at)).toEqual([
      0, 0.39, 0.75, 1, 1.25, 2, 2.39, 2.75, 3, 3.25,
    ])
  }
  await click(page, 'Half speed')
  const changed = recorder(await state(page)).tracks
  expect(changed[0].clip).toEqual(lead.clip)
  expect(changed[1].clip).toEqual(drums.clip)
  await button(page, 'Clock output').click({ button: 'right' })
  await expect(page.locator('g.cable')).toHaveCount(3)
  await click(page, 'Undo')
  await expect(page.locator('g.cable')).toHaveCount(5)
  await click(page, 'Clock menu')
  await click(page, 'Remove')
  await expect(page.locator('g.cable')).toHaveCount(3)
  await saved(page)
})

test.describe('touch cables', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('attaches notes and blue clock leads across stacked modules without changing controls underneath', async ({
    page,
  }) => {
    const initial = await state(page)
    const tap = async (name: string) => {
      const b = button(page, name)
      await b.scrollIntoViewIfNeeded()
      await b.tap()
    }
    await tap('Add Clock')
    await expect(page.locator('.module.clock')).toBeInViewport({ ratio: 0.9 })
    await tap('Clock output')
    await expect(page.getByText('Choose a synth, drum machine or tab')).toBeVisible()
    const pad = button(page, 'Kick step 1')
    await pad.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const pos = await center(pad)
    await page.touchscreen.tap(pos.x, pos.y)
    await expect(button(page, 'Disconnect Clock from Drum Machine')).toHaveCount(1)
    await expect(pad).toHaveAttribute('aria-pressed', 'true')
    await tap('Notepad attachment')
    await tap('Attach note to MIDI Synth')
    await expect(button(page, 'Disconnect Notepad from MIDI Synth')).toHaveCount(1)
    await saved(page)
    await page.reload()
    await expect(page.locator('g.cable')).toHaveCount(4)
    expect((await state(page)).modules[1]).toMatchObject(initial.modules[1])
    await page.screenshot({ path: '.artifacts/touch-leads.png' })
    await tap('Free canvas')
    await expect(page.locator('.world g.cable')).toHaveCount(4)
  })
})
