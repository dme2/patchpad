import { expect, test as base, type Page } from '@playwright/test'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createApp } from '../server.js'
import { newProject } from '../shared/model'
import { encodeWave } from '../src/audio/codec'

const test = base.extend<{ site: string; libraryPassword: string }>({
  libraryPassword: ['', { option: true }],
  site: async ({ libraryPassword }, use) => {
    const app = await createApp({ file: ':memory:', password: '', libraryPassword, basePath: '/music' })
    app.listen(0, '127.0.0.1')
    await once(app, 'listening')
    try {
      await use('http://127.0.0.1:' + app.address().port + '/music/')
    } finally {
      app.closeAllConnections()
      app.close()
    }
  },
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const click = (page: Page, name: string) => button(page, name).click({ timeout: 5000 })
const rows = (page: Page) => page.locator('.project-row')
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search projects' })
const open = (page: Page, name: string) => page.getByRole('link', { name: 'Open ' + name, exact: true })
const menu = async (page: Page, name: string) => {
  await click(page, 'Project menu')
  await click(page, name)
}
async function library(page: Page) {
  await menu(page, 'All projects')
  await expect(page.getByRole('dialog')).toBeVisible()
}
async function seed(page: Page, site: string, title: string) {
  const project = { ...newProject(), title }
  const response = await page.request.post(site + 'api/projects', { data: { project } })
  expect(response.status()).toBe(201)
  return (await response.json()).id as string
}

test('the toolbar shows every saved project without leaving the current board', async ({ page, site }) => {
  const first = await seed(page, site, 'Original')
  const other = await seed(page, site, 'Other project')
  const url = site + 'p/' + first
  await page.goto(url)
  const browse = button(page, 'Show all projects')
  await expect(browse).toBeVisible()
  await expect(browse).toHaveText('All projects')
  await expect(browse).toHaveAttribute('aria-haspopup', 'dialog')
  await page.locator('textarea').fill('An unfinished idea')
  await browse.click()
  await expect(page.getByRole('dialog', { name: 'All projects' })).toBeVisible()
  await expect(rows(page)).toHaveCount(2)
  await expect(button(page, 'Show all')).toHaveCount(0)
  await expect(open(page, 'Original')).toHaveAttribute('aria-current', 'page')
  await expect(page).toHaveURL(url)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('textarea')).toHaveValue('An unfinished idea')
  await browse.press('Space')
  await expect(rows(page)).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(browse).toBeFocused()
  await browse.press('Enter')
  await open(page, 'Other project').click()
  await expect(page).toHaveURL(site + 'p/' + other)
  await click(page, 'Show all projects')
  await open(page, 'Original').click()
  await expect(page.locator('textarea')).toHaveValue('An unfinished idea')
  await click(page, 'Count-in')
  await click(page, 'Record')
  await expect(button(page, 'Cancel count-in')).toBeVisible()
  await expect(browse).toBeDisabled()
  await click(page, 'Project menu')
  await expect(button(page, 'Delete project')).toBeDisabled()
  await page.keyboard.press('Escape')
  await click(page, 'Cancel count-in')
  await expect(browse).toBeEnabled()
})

test('the direct library creates nothing and includes renamed, copied, imported and demo projects', async ({
  page,
  site,
}) => {
  await page.goto(site + 'projects/')
  await expect(page.getByText('No projects yet')).toBeVisible()
  await page.reload()
  await expect(page.getByText('No projects yet')).toBeVisible()
  await click(page, 'New project')
  await expect(page.getByText('Start a new patch')).toBeVisible()
  const original = page.url()
  await menu(page, 'Rename project')
  await page.getByLabel('Project name').fill('Evening')
  await click(page, 'Rename')
  await library(page)
  await expect(rows(page)).toHaveCount(1)
  await expect(open(page, 'Evening')).toHaveAttribute('aria-current', 'page')
  await open(page, 'Evening').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(original)
  const download = page.waitForEvent('download')
  await menu(page, 'Download project')
  const buffer = await readFile(await (await download).path())
  await menu(page, 'Duplicate project')
  await expect(page.locator('.project-name')).toHaveText('Evening copy')
  const copy = page.url()
  const chooser = page.waitForEvent('filechooser')
  await menu(page, 'Import project…')
  await (await chooser).setFiles({ name: 'Example.patchpad', mimeType: 'application/octet-stream', buffer })
  await expect(page.locator('.project-name')).toHaveText('Evening')
  const imported = page.url()
  await menu(page, 'Open fresh demo')
  await expect(page.locator('.project-name')).toHaveText('Midnight Loop')
  const demo = page.url()
  await library(page)
  await expect(rows(page)).toHaveCount(4)
  await expect(open(page, 'Evening')).toHaveCount(2)
  await expect(page.locator('.project-row a').first()).toHaveAttribute('href', demo)
  const links = await page
    .locator('.project-row a')
    .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))
  expect(links).toEqual([demo, imported, copy, original])
  await page.keyboard.press('Escape')
  await page.locator('textarea').fill('Latest idea')
  await library(page)
  await open(page, 'Evening copy').click()
  await expect(page).toHaveURL(copy)
  await library(page)
  await open(page, 'Midnight Loop').click()
  await expect(page.locator('textarea')).toHaveValue('Latest idea')
})

test('search and sorting cover all projects beyond the first page in a fresh browser', async ({
  page,
  site,
}) => {
  const first = await seed(page, site, 'Riff 1')
  for (let i = 2; i <= 103; i++) await seed(page, site, 'Riff ' + i)
  const get = await page.request.get(site + 'api/projects/' + first)
  const doc = await get.json()
  const edited = await page.request.put(site + 'api/projects/' + first, {
    data: { ...doc, project: { ...doc.project, title: 'Riff 1 revised' } },
  })
  expect(edited.ok()).toBe(true)
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/')) requests.push(r.url())
  })
  await page.goto(site + 'projects')
  await expect(page.getByRole('status')).toHaveText('103 projects')
  expect(requests.every((url) => url === site + 'api/projects/list')).toBe(true)
  await expect(rows(page)).toHaveCount(50)
  await expect(rows(page).first()).toContainText('Riff 1 revised')
  await click(page, 'Show all')
  await expect(rows(page)).toHaveCount(103)
  await page.getByLabel('Sort projects').selectOption('created')
  await expect(rows(page)).toHaveCount(103)
  await expect(rows(page).first()).toContainText('Riff 103')
  await search(page).fill('rIFF 1 revised')
  await expect(page.getByRole('status')).toHaveText('1 of 103 projects')
  await search(page).fill(site + 'p/' + first)
  await expect(open(page, 'Riff 1 revised')).toHaveAttribute('href', site + 'p/' + first)
  await search(page).fill('missing')
  await expect(page.getByText('No matching projects')).toBeVisible()
  await click(page, 'Clear search')
  await expect(rows(page)).toHaveCount(103)
  await click(page, 'Show fewer')
  await expect(rows(page)).toHaveCount(50)
  await page.getByLabel('Sort projects').selectOption('title')
  await expect(rows(page).nth(1).locator('strong')).toHaveText('Riff 2')
  await click(page, 'Show 50 more')
  await expect(rows(page)).toHaveCount(100)
  await click(page, 'Show 3 more')
  await expect(rows(page)).toHaveCount(103)
  await open(page, 'Riff 103').click()
  await expect(page.locator('.project-name')).toHaveText('Riff 103')
  await page.evaluate(() => localStorage.clear())
  await library(page)
  await expect(page.locator('.library-labels')).toContainText('103 projects')
  await click(page, 'Show all')
  await expect(rows(page)).toHaveCount(103)
  await search(page).fill(first.slice(0, 8))
  await open(page, 'Riff 1 revised').click()
  await expect(page).toHaveURL(site + 'p/' + first)
})

test('recovering the list and copying links both work without navigating away', async ({ page, site }) => {
  const id = await seed(page, site, 'After dark')
  await page.route('**/api/projects/list', (route) => route.abort(), { times: 1 })
  await page.goto(site + 'projects')
  await expect(page.getByRole('alert')).toContainText('Couldn’t load projects')
  await click(page, 'Try again')
  await expect(rows(page)).toHaveCount(1)
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          Object.assign(window, { copiedUrl: value })
        },
      },
    }),
  )
  await click(page, 'Copy link for After dark')
  await expect(button(page, 'Copied link for After dark')).toBeVisible()
  expect(await page.evaluate(() => (window as any).copiedUrl)).toBe(site + 'p/' + id)
  await seed(page, site, 'Bassline')
  await click(page, 'Refresh projects')
  await expect(rows(page)).toHaveCount(2)
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }),
  )
  await click(page, 'Copy link for Bassline')
  await expect(page.getByRole('textbox', { name: 'Link for Bassline' })).toHaveValue(/^http:.*\/music\/p\//)
  await click(page, 'Hide link')
  await expect(page).toHaveURL(site + 'projects')
  await page.goto(site + 'p/00000000-0000-0000-0000-000000000000')
  await page.getByRole('link', { name: 'All projects' }).click()
  await expect(rows(page)).toHaveCount(2)
})

test('a save conflict blocks a library switch and keeps local edits recoverable', async ({ page, site }) => {
  const first = await seed(page, site, 'First')
  await seed(page, site, 'Second')
  await page.goto(site + 'p/' + first)
  await expect(button(page, 'Saved')).toBeVisible()
  const doc = await (await page.request.get(site + 'api/projects/' + first)).json()
  const external = await page.request.put(site + 'api/projects/' + first, { data: doc })
  expect(external.ok()).toBe(true)
  await page.locator('textarea').fill('In progress')
  // The autosave conflict takes priority over the first request to browse.
  await expect(page.getByRole('dialog', { name: 'This project changed elsewhere' })).toBeVisible()
  await click(page, 'Close')
  await library(page)
  await open(page, 'Second').click()
  await expect(page.getByRole('dialog', { name: 'This project changed elsewhere' })).toBeVisible()
  await expect(page).toHaveURL(site + 'p/' + first)
  await click(page, 'Save a copy')
  await expect(page.locator('.project-name')).toHaveText('First copy')
  await expect(page.locator('textarea')).toHaveValue('In progress')
  await library(page)
  await expect(rows(page)).toHaveCount(3)
})

test('a hosted library shows work by other browsers without any shared links', async ({
  page,
  site,
  browser,
}) => {
  const headers = { 'x-forwarded-proto': 'https' }
  const visitor = await browser.newContext({ extraHTTPHeaders: headers })
  try {
    const editor = await visitor.newPage()
    await editor.goto(site + 'projects')
    await click(editor, 'New project')
    await menu(editor, 'Rename project')
    await editor.getByLabel('Project name').fill('Band rehearsal')
    await click(editor, 'Rename')
    await expect(button(editor, 'Saved')).toBeVisible()
    const original = editor.url()

    await page.setExtraHTTPHeaders(headers)
    await page.goto(site + 'projects')
    await expect(page.getByRole('heading', { name: 'All projects' })).toBeVisible()
    await expect(open(page, 'Band rehearsal')).toHaveAttribute('href', original)
    await expect(button(page, 'Unlock all projects')).toHaveCount(0)
    await expect(page.getByText('Everyone with access', { exact: false })).toBeVisible()
    await menu(editor, 'Duplicate project')
    await expect(editor.locator('.project-name')).toHaveText('Band rehearsal copy')
    await click(page, 'Refresh projects')
    await expect(rows(page)).toHaveCount(2)
    await expect(open(page, 'Band rehearsal copy')).toHaveAttribute('href', editor.url())
    await open(page, 'Band rehearsal copy').click()
    await expect(page.locator('.project-name')).toHaveText('Band rehearsal copy')
    await click(page, 'Show all projects')
    await expect(rows(page)).toHaveCount(2)
    await open(page, 'Band rehearsal').click()
    await expect(page).toHaveURL(original)
    await menu(page, 'Rename project')
    await page.getByLabel('Project name').fill('Next rehearsal')
    await click(page, 'Rename')
    await expect(button(page, 'Saved')).toBeVisible()
    await click(editor, 'Show all projects')
    await expect(open(editor, 'Next rehearsal')).toHaveAttribute('href', original)
  } finally {
    await visitor.close()
  }
})

test('deleting from the library only affects the selected ID and preserves the open board', async ({
  page,
  site,
}) => {
  const first = await seed(page, site, 'Same name')
  const second = await seed(page, site, 'Same name')
  const current = await seed(page, site, 'Draft')
  await page.goto(site + 'p/' + first)
  await expect(button(page, 'Saved')).toBeVisible()
  await page.goto(site + 'p/' + current)
  await page.locator('textarea').fill('Keep this change')
  await library(page)
  await search(page).fill(first.slice(0, 8))
  await click(page, 'Delete Same name')
  const dialog = page.getByRole('dialog', { name: 'Delete project?' })
  await expect(dialog).toContainText(first.slice(0, 8))
  await expect(dialog).toContainText('recordings for everyone')
  await expect(button(page, 'Cancel')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(open(page, 'Same name')).toHaveAttribute('href', site + 'p/' + first)
  await click(page, 'Delete Same name')
  await click(page, 'Delete project')
  await expect(page.getByText('No matching projects')).toBeVisible()
  await expect(search(page)).toHaveValue(first.slice(0, 8))
  await expect(search(page)).toBeFocused()
  await click(page, 'Clear search')
  await expect(open(page, 'Same name')).toHaveAttribute('href', site + 'p/' + second)
  await expect(rows(page)).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(site + 'p/' + current)
  await expect(page.locator('textarea')).toHaveValue('Keep this change')
  await click(page, 'Project menu')
  await expect(button(page, 'Same name')).toHaveCount(0)
  expect((await page.request.get(site + 'api/projects/' + first)).status()).toBe(404)
})

test('deleting the current project waits for saves, clears local shortcuts and leaves the library empty', async ({
  page,
  site,
}) => {
  const id = await seed(page, site, 'Last song')
  const url = site + 'p/' + id
  await page.goto(url)
  await menu(page, 'Delete project')
  await click(page, 'Cancel')
  await expect(page).toHaveURL(url)
  await page.locator('textarea').fill('Pending edit')
  await menu(page, 'Delete project')
  const doc = await (await page.request.get(site + 'api/projects/' + id)).json()
  expect(doc.project.modules[3].text).toBe('Pending edit')
  await page.evaluate((key) => localStorage.setItem('patchpad:/music/:draft:' + key, 'old draft'), id)
  await click(page, 'Delete project')
  await expect(page).toHaveURL(site + 'projects')
  await expect(page.getByText('No projects yet')).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(id)
  await page.goto(site)
  await expect(page).toHaveURL(site + 'projects')
  await expect(page.getByText('No projects yet')).toBeVisible()
  await page.goto(url)
  await expect(page.getByText('This project no longer exists.')).toBeVisible()
  await page.getByRole('link', { name: 'All projects' }).click()
  await expect(page.getByText('No projects yet')).toBeVisible()
})

test('a changed project cannot be deleted from a stale confirmation or a stale editor', async ({
  page,
  site,
}) => {
  const id = await seed(page, site, 'Old title')
  const api = site + 'api/projects/' + id
  await page.goto(site + 'p/' + id)
  await menu(page, 'Delete project')
  const doc = await (await page.request.get(api)).json()
  doc.project.title = 'New title'
  expect((await page.request.put(api, { data: doc })).ok()).toBe(true)
  await click(page, 'Delete project')
  await expect(page.getByRole('alert')).toContainText('This project changed')
  await expect(button(page, 'Delete project')).toHaveCount(0)
  await click(page, 'Cancel')
  await library(page)
  await click(page, 'Delete New title')
  await expect(page.getByRole('alert')).toContainText('This project changed')
  await click(page, 'Reload project')
  await expect(button(page, 'Project menu')).toHaveText('New title')
  await library(page)
  await click(page, 'Delete New title')
  await click(page, 'Delete project')
  await expect(page).toHaveURL(site + 'projects')
  await expect(page.getByText('No projects yet')).toBeVisible()
})

test('a different browser can delete a project and a stale tab can rescue edits under a new link', async ({
  page,
  site,
  browser,
}) => {
  const id = await seed(page, site, 'Session')
  const api = site + 'api/projects/'
  const doc = await (await page.request.get(api + id)).json()
  const wav = encodeWave([Float32Array.from([0, 0.3, -0.3, 0])], 44100)
  const upload = await page.request.post(api + id + '/audio', {
    headers: { 'content-type': 'audio/wav' },
    data: Buffer.from(wav),
  })
  const { asset } = await upload.json()
  const track = doc.project.modules[2].tracks[3]
  track.title = 'Room mic'
  track.clip = { kind: 'audio', title: 'Take', asset, duration: 4 / 44100, peaks: [0.3] }
  expect((await page.request.put(api + id, { data: doc })).ok()).toBe(true)
  await page.goto(site + 'p/' + id)
  await expect(button(page, 'Saved')).toBeVisible()
  const other = await browser.newPage({ extraHTTPHeaders: { 'x-forwarded-proto': 'https' } })
  try {
    await other.goto(site + 'projects')
    await click(other, 'Delete Session')
    await click(other, 'Delete project')
    await expect(other.getByText('No projects yet')).toBeVisible()
    await page.locator('textarea').fill('My local work')
    await expect(page.getByRole('dialog', { name: 'This project was deleted' })).toBeVisible()
    await click(page, 'Save a copy')
    await expect(button(page, 'Project menu')).toHaveText('Session copy')
    await expect(page.locator('textarea')).toHaveValue('My local work')
    await expect(page).not.toHaveURL(site + 'p/' + id)
    const copy = await (await page.request.get(api + page.url().split('/').at(-1))).json()
    expect(copy.project.modules[2].tracks[3]).toMatchObject({ title: 'Room mic', clip: null })
    expect(copy.project.modules[2].tracks[0]).toEqual(doc.project.modules[2].tracks[0])
    expect((await page.request.get(api + id + '/audio/' + asset)).status()).toBe(404)
    await click(other, 'Refresh projects')
    await expect(rows(other)).toHaveCount(1)
    await expect(open(other, 'Session copy')).toHaveAttribute('href', page.url())
    expect((await page.request.get(site + 'api/projects/' + id)).status()).toBe(404)
  } finally {
    await other.close()
  }
})

test('a failed delete leaves the entry available and a later delete notifies other tabs', async ({
  page,
  site,
  context,
}) => {
  const id = await seed(page, site, 'Rehearsal')
  const editor = await context.newPage()
  await editor.goto(site + 'p/' + id)
  await expect(button(editor, 'Saved')).toBeVisible()
  await page.goto(site + 'projects')
  await page.route('**/api/projects/' + id, (route) => route.abort(), { times: 1 })
  await click(page, 'Delete Rehearsal')
  await click(page, 'Delete project')
  await expect(page.getByRole('alert')).toContainText('Couldn’t confirm deletion')
  await click(page, 'Cancel')
  await expect(open(page, 'Rehearsal')).toBeVisible()
  expect((await page.request.get(site + 'api/projects/' + id)).ok()).toBe(true)
  await click(page, 'Delete Rehearsal')
  await click(page, 'Delete project')
  await expect(page.getByText('No projects yet')).toBeVisible()
  await editor.bringToFront()
  await expect(editor.getByRole('dialog', { name: 'This project was deleted' })).toBeVisible()
  await editor.getByRole('link', { name: 'All projects' }).click()
  await expect(editor.getByText('No projects yet')).toBeVisible()
})

test.describe('password-protected project library', () => {
  test.use({ libraryPassword: 'separate library pass' })
  test('a project created in another tab keeps all fifteen previous shortcuts accessible', async ({
    page,
    site,
    context,
  }) => {
    const recent = []
    for (let i = 15; i > 0; i--) {
      const title = 'Song ' + i
      recent.push({ title, id: await seed(page, site, title) })
    }
    await seed(page, site, 'Other visitor')
    await page.goto(site + 'projects')
    await expect(page.getByText('No projects yet')).toBeVisible()
    await page.evaluate((entries) => {
      localStorage.setItem('patchpad:/music/:recent', JSON.stringify(entries))
    }, recent)
    await page.reload()
    await expect(rows(page)).toHaveCount(15)

    const editor = await context.newPage()
    await editor.goto(site + 'projects')
    await click(editor, 'New project')
    await expect(editor.getByText('Start a new patch')).toBeVisible()
    await menu(editor, 'Rename project')
    await editor.getByLabel('Project name').fill('Song 16')
    await click(editor, 'Rename')
    await expect(button(editor, 'Saved')).toBeVisible()
    await page.bringToFront()
    await expect(rows(page)).toHaveCount(16)
    await expect(open(page, 'Song 1')).toBeVisible()
    await expect(open(page, 'Song 16')).toHaveAttribute('href', editor.url())
    await expect(open(page, 'Other visitor')).toHaveCount(0)
    await open(page, 'Song 1').click()
    await expect(page.locator('.project-name')).toHaveText('Song 1')
    await page.goBack()
    await expect(rows(page)).toHaveCount(16)
  })

  test('visitors see known projects, the owner can unlock the whole list and the password is temporary', async ({
    page,
    site,
  }) => {
    const known = await seed(page, site, 'Shared loop')
    const other = await seed(page, site, 'Private loop')
    await page.goto(site + 'p/' + known)
    await click(page, 'Show all projects')
    await expect(rows(page)).toHaveCount(1)
    await expect(open(page, 'Shared loop')).toBeVisible()
    await expect(open(page, 'Private loop')).toHaveCount(0)
    await click(page, 'Unlock all projects')
    await page.getByLabel('Library password').fill('incorrect')
    await click(page, 'Unlock')
    await expect(page.getByRole('alert')).toHaveText('Incorrect library password.')
    await expect(open(page, 'Private loop')).toHaveCount(0)
    await page.getByLabel('Library password').fill('separate library pass')
    await click(page, 'Unlock')
    await expect(rows(page)).toHaveCount(2)
    await expect(open(page, 'Private loop')).toHaveAttribute('href', site + 'p/' + other)
    const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href]))
    expect(storage).not.toContain('separate library pass')
    expect(storage).not.toContain(other)
    await click(page, 'Lock library')
    await expect(rows(page)).toHaveCount(1)
    await click(page, 'Close')
    await library(page)
    await expect(rows(page)).toHaveCount(1)
    await expect(button(page, 'Unlock all projects')).toBeVisible()
    await page.goto(site + 'projects')
    await expect(rows(page)).toHaveCount(1)
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await expect(page.getByText('No projects yet')).toBeVisible()
    await expect(open(page, 'Private loop')).toHaveCount(0)
  })
})

test.describe('mobile projects', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('a long project title fits the delete confirmation at 320px', async ({ page, site }) => {
    const title = 'W'.repeat(80)
    await seed(page, site, title)
    await page.goto(site + 'projects')
    await page.setViewportSize({ width: 320, height: 640 })
    await button(page, 'Delete ' + title).tap()
    const dialog = page.getByRole('dialog', { name: 'Delete project?' })
    await expect(dialog).toContainText(title)
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await button(page, 'Delete project').tap()
    await expect(page.getByText('No projects yet')).toBeVisible()
  })
  test('the library fits narrow screens, scrolls and opens a project by touch', async ({ page, site }) => {
    const id = await seed(page, site, 'Bass sketch')
    for (let i = 1; i <= 10; i++) await seed(page, site, 'Test ' + i + ' abc'.repeat(17))
    await page.goto(site + 'projects')
    await expect(rows(page)).toHaveCount(11)
    await open(page, 'Bass sketch').tap()
    await expect(page).toHaveURL(site + 'p/' + id)
    await button(page, 'Show all projects').tap()
    await expect(rows(page)).toHaveCount(11)
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 670 })
      const dialog = page.getByRole('dialog')
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await page.locator('.project-list').evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
        true,
      )
    }
    await search(page).fill('Test 3 ')
    await expect(rows(page)).toHaveCount(1)
    await rows(page).first().locator('a').tap()
    await expect(page.locator('.project-name')).toHaveText(/^Test 3/)
    await page.setViewportSize({ width: 320, height: 670 })
    const browse = button(page, 'Show all projects')
    await expect(browse).toBeVisible()
    await expect(browse.locator('span')).toBeHidden()
    await browse.tap()
    await expect(rows(page)).toHaveCount(11)
    await expect(page.locator('a[aria-current="page"]')).toHaveAttribute('href', page.url())
  })
})
