import { expect, test } from '@playwright/test'
import { once } from 'node:events'
import { createApp } from '../server.js'

test('runs behind a website path with nested links, fonts, audio processing and project navigation', async ({
  page,
  browserName,
}) => {
  const app = await createApp({ file: ':memory:', password: '', basePath: '/tools/music/' })
  const failures: string[] = []
  page.on('response', (res) => {
    if (res.status() >= 400) failures.push(res.url())
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  try {
    const origin = 'http://127.0.0.1:' + app.address().port
    const url = origin + '/tools/music'
    await page.goto(url)
    await expect(page).toHaveURL(new RegExp(url + '/p/[\\w-]+$'))
    const first = page.url()
    await expect(page.getByRole('heading', { name: 'MIDI Synth' })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.fonts.check('14px Inter'))).toBe(true)
    expect(await page.evaluate(() => document.querySelector('img')?.naturalWidth)).toBeGreaterThan(0)
    await page.locator('textarea').fill('Mounted on an existing site')
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible()
    await page.reload()
    await expect(page.locator('textarea')).toHaveValue('Mounted on an existing site')
    if (browserName === 'chromium') {
      await page.getByRole('button', { name: 'Track 4 settings' }).click()
      await page.getByRole('button', { name: 'Microphone' }).click()
      await page.getByRole('button', { name: 'Record', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible()
      await page.waitForTimeout(490)
      await page.getByRole('button', { name: 'Stop recording' }).click()
      await expect(page.locator('.clip.audio')).toHaveCount(1)
    }
    await page.getByRole('button', { name: 'Project menu' }).click()
    await page.getByRole('button', { name: 'Duplicate project' }).click()
    await expect(page).not.toHaveURL(first)
    await expect(page).toHaveURL(new RegExp(url + '/p/[\\w-]+$'))
    await expect(page.locator('textarea')).toHaveValue('Mounted on an existing site')
    expect(failures).toEqual([])
    expect((await page.request.get(origin + '/')).status()).toBe(404)
  } finally {
    app.close()
  }
})

test('development server renders an editable board and isolates its data directory', async ({ page }) => {
  const app = await createApp({ file: ':memory:', password: '', basePath: '', dev: true })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  try {
    const origin = 'http://127.0.0.1:' + app.address().port
    await page.goto(origin)
    await expect(page.locator('textarea')).toBeVisible()
    await page.locator('textarea').fill('Developer sketch')
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible()
    await page.reload()
    await expect(page.locator('textarea')).toHaveValue('Developer sketch')
    const status = (
      await page.request.get(origin + '/data/patchpad.sqlite', {
        headers: { accept: 'application/octet-stream' },
      })
    ).status()
    expect([403, 404]).toContain(status)
  } finally {
    app.close()
  }
})
