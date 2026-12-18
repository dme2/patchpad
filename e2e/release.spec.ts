import { test, expect } from '@playwright/test'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { unzipSync } from 'fflate'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const archive = new URL('../release/Patchpad.zip', import.meta.url)
test('standalone package runs without npm or a source tree and restores a backup on a fresh port', async ({
  page,
}) => {
  test.skip(!existsSync(archive), 'Build the standalone archive with npm run release first.')
  const files = unzipSync(await readFile(archive))
  const scratch = await mkdtemp(join(tmpdir(), 'patchpad-release-'))
  const cwd = join(scratch, 'Patchpad')
  const db = join(scratch, 'projects.sqlite')
  const backupFile = join(scratch, 'restored.sqlite')
  const serve = async (file: string) => {
    const child = spawn(process.execPath, ['server.mjs'], {
      cwd,
      env: { PORT: '0', HOST: '127.0.0.1', PATCHPAD_DB: file, PATCHPAD_PATH: '/patchpad' },
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    const url = await Promise.race([
      once(child.stdout, 'data').then(([data]) => String(data).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]),
      once(child, 'exit').then(() => {
        throw new Error(stderr)
      }),
    ])
    return {
      url,
      close: async () => {
        const exited = once(child, 'exit')
        child.kill()
        await exited
      },
    }
  }
  let server: Awaited<ReturnType<typeof serve>> | undefined
  try {
    expect(files['Patchpad/DEPLOYMENT.md']).toBeDefined()
    for (const [entry, content] of Object.entries(files)) {
      expect(entry).toMatch(
        /^Patchpad\/(?:dist\/.+|scripts\/mac-midi\.m|NOTICES\.txt|README\.md|DEPLOYMENT\.md|backup\.mjs|server\.mjs)$/,
      )
      expect(entry).not.toContain('..')
      const dest = join(scratch, entry)
      await mkdir(dirname(dest), { recursive: true })
      await writeFile(dest, content)
    }
    server = await serve(db)
    await page.goto(server.url + '/patchpad/')
    await expect(page.getByRole('heading', { name: 'MIDI Synth' })).toBeVisible()
    const location = new URL(page.url()).pathname
    expect(location).toMatch(/^\/patchpad\/p\/[a-f0-9-]{36}$/)
    await page.locator('textarea').fill('In the distributed build')
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Add track' }).click()
    await page.getByRole('button', { name: 'Track 8 settings' }).click()
    await page.getByRole('button', { name: 'Rename track' }).click()
    await page.getByLabel('Track title').fill('Last harmony')
    await page.getByRole('button', { name: 'Rename', exact: true }).click()
    await page.getByRole('button', { name: 'Add Tab Editor' }).click()
    await page.getByRole('button', { name: '5 strings' }).click()
    await page.locator('[data-tab-cell="4-0"]').click()
    await page.keyboard.type('12')
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible()
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.locator('output')).not.toHaveText('00:00.00')
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    const bak = spawn(process.execPath, ['backup.mjs', backupFile], { cwd, env: { PATCHPAD_DB: db } })
    const [code] = await once(bak, 'exit')
    expect(code).toBe(0)
    await server.close()
    server = undefined
    server = await serve(backupFile)
    // A fresh origin and forwarding headers exercise the same library path
    // used by a website visitor who has never received this project link.
    await page.setExtraHTTPHeaders({ 'x-forwarded-proto': 'https' })
    await page.goto(server.url + '/patchpad/projects')
    await expect(page.getByRole('heading', { name: 'All projects' })).toBeVisible()
    const savedBoard = page.getByRole('link', { name: 'Open Midnight Loop' })
    await expect(savedBoard).toHaveAttribute('href', server.url + location)
    await savedBoard.click()
    await expect(page).toHaveURL(server.url + location)
    await expect(page.locator('textarea')).toHaveValue('In the distributed build')
    await expect(page.getByRole('button', { name: 'Track 8 settings' })).toHaveText('Last harmony')
    await expect(page.getByRole('button', { name: 'Add track' })).toBeDisabled()
    await expect(page.getByRole('grid', { name: '5-string tablature, bar 1' })).toBeVisible()
    await expect(page.locator('[data-tab-cell="4-0"]')).toHaveText('12')
    await expect(page.locator('.cable')).toHaveCount(2)
    await page.getByRole('button', { name: 'Project menu' }).click()
    await page.getByRole('button', { name: 'Delete project', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete project' }).click()
    await expect(page).toHaveURL(server.url + '/patchpad/projects')
    await expect(page.getByText('No projects yet')).toBeVisible()
  } finally {
    await server?.close()
    await rm(scratch, { recursive: true, force: true })
  }
})
