import { expect, test } from '@playwright/test'
import type { ServerResponse } from 'node:http'
import { once } from 'node:events'
import { createApp } from '../server.js'
import type { Project } from '../shared/model'

test('direct input tests notes silently, records them after connecting and recovers after unplugging', async ({
  page,
}) => {
  let streams = 0
  let closed = 0
  let requests = 0
  let stream: ServerResponse
  const macMidi = {
    list() {
      requests++
      return [
        { uid: 101, name: 'Keys' },
        { uid: -8, name: 'Studio Pads' },
      ]
    },
    listen(uid: number, res: ServerResponse) {
      if (uid !== -8) throw Error('Unexpected MIDI source')
      streams++
      stream = res
      res.once('close', () => {
        closed++
      })
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      res.write(Buffer.from([1, 0, 0]))
    },
  }
  const app = await createApp({ file: ':memory:', password: '', basePath: '', macMidi })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  const origin = 'http://127.0.0.1:' + app.address().port
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = (name: string) => button(name).click({ timeout: 4000 })
  const send = (...bytes: number[]) => {
    stream.write(Buffer.from(bytes))
  }
  const active = page.locator('.keyboard .pressed')
  const monitor = page.locator('.midi-monitor')
  const controller = page.getByRole('combobox', { name: 'Controller' })
  const channel = page.getByRole('combobox', { name: 'Channel', exact: true })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    // Direct Mac input works even when the browser has no Web MIDI support.
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: undefined }),
    )
    await page.goto(origin)
    await expect(button('MIDI In')).toBeVisible()
    expect(requests).toBe(0)
    await click('Project menu')
    await click('New blank project')
    await expect(page.getByText('Start a new patch')).toBeVisible()
    await click('Add MIDI Synth')
    await click('Add 4-Track Recorder')
    await click('MIDI Synth output')
    await click('Track 1 input')
    await click('MIDI In')
    await expect(button('Mac MIDI')).toHaveAttribute('aria-pressed', 'true')
    await expect(controller.locator('option')).toHaveText(['Keys', 'Studio Pads'])
    expect(streams).toBe(0)
    await click('Web MIDI')
    await expect(page.getByRole('alert')).toContainText('Web MIDI')
    await click('Mac MIDI')
    await controller.selectOption({ label: 'Studio Pads' })
    await channel.selectOption('3')
    await click('Test input')
    await expect(monitor).toContainText('Press a key')
    send(0x94, 60)
    await expect(monitor).toContainText('Press a key')
    send(88, 0x84, 60, 0)
    await expect(monitor).toContainText('C4 · Channel 5 · Velocity 88')
    await expect(monitor).toContainText('Choose All channels')
    await expect(active).toHaveCount(0)
    await click('Clear recent notes')
    // Pads and keys can share a port, even with different channels. Several
    // taps can arrive in the same chunk, including identical pitches.
    send(0x99, 45, 88, 0x89, 45, 0, 0x90, 60, 90, 0x80, 60, 0, 0x99, 45, 88, 0x99, 45, 0)
    const recent = monitor.getByRole('listitem')
    await expect(recent).toHaveCount(3)
    await expect(recent.nth(1)).toHaveAccessibleName('C4, channel 1, velocity 90, filtered')
    await channel.selectOption('0')
    await expect(recent.nth(1)).toHaveAccessibleName('C4, channel 1, velocity 90')
    await expect(monitor).not.toContainText('Choose All channels')
    await click('Connect')
    await expect(button('MIDI In')).toContainText('Studio Pads')
    expect(streams).toBe(1)
    // Only the new performance should be recorded, never the test input.
    await click('Record')
    await expect(button('Stop recording')).toBeVisible()
    send(0x94, 62, 121, 0x94, 65, 70, 0xb4, 64, 127, 0x84, 62, 0, 0x94, 65, 0)
    await expect(active).toHaveCount(2)
    await expect(button('MIDI In')).toContainText('F4 +1')
    await page.waitForTimeout(180)
    send(0xb4, 64, 0)
    await expect(active).toHaveCount(0)
    await click('Stop')
    await expect(button('Saved')).toBeVisible()
    const response = await page.request.get(origin + '/api/projects/' + page.url().split('/').at(-1))
    const project: Project = (await response.json()).project
    const clip = project.modules.find((m) => m.kind === 'recorder')!.tracks[0].clip
    if (clip?.kind !== 'synth') throw Error('Expected MIDI recording')
    expect(clip.notes.map((n) => [n.key, Math.round(n.velocity * 127)])).toEqual([
      [62, 121],
      [65, 70],
    ])
    expect(JSON.stringify(project)).not.toContain('Studio Pads')
    send(0x90, 67, 90)
    await expect(active).toHaveCount(1)
    send(0, 0, 0)
    await expect(active).toHaveCount(0)
    await expect(button('MIDI In')).toContainText('Offline')
    send(1, 0, 0, 0x90, 64, 100)
    await expect(active).toHaveCount(1)
    await click('MIDI In')
    await expect(monitor).toContainText('E4 · Channel 1 · Velocity 100')
    await expect(recent).toHaveCount(1)
    await click('Disconnect')
    await expect(active).toHaveCount(0)
    await expect.poll(() => closed).toBe(1)
    await click('MIDI In')
    await controller.selectOption({ label: 'Studio Pads' })
    await click('Test input')
    await expect(monitor).toContainText('Press a key')
    await click('Close')
    await expect.poll(() => closed).toBe(2)
    await page.reload()
    await expect(button('MIDI In')).toHaveText('MIDI In')
    await expect(page.locator('.clip-roll rect')).toHaveCount(2)
    expect(streams).toBe(2)
    expect(errors).toEqual([])
  } finally {
    app.close()
    app.closeAllConnections()
  }
})

test('only an enabled local page can request the Mac input list', async ({ request }) => {
  const standard = await request.get('/')
  expect(await standard.text()).not.toContain('patchpad-mac-midi')
  expect((await request.post('/api/mac-midi', { data: {} })).status()).toBe(404)
  let calls = 0
  const macMidi = {
    list: () => {
      calls++
      return []
    },
    listen: () => {
      calls++
      throw Error('Unexpected stream')
    },
  }
  const app = await createApp({ file: ':memory:', basePath: '', password: '', macMidi })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  const origin = 'http://127.0.0.1:' + app.address().port
  try {
    const html = await (await request.get(origin)).text()
    const key = html.match(/name="patchpad-mac-midi" content="([^"]+)"/)?.[1]
    if (!key) throw Error('Missing local access key')
    const forwarded = await request.get(origin, { headers: { 'X-Forwarded-For': '127.0.0.1' } })
    expect(await forwarded.text()).not.toContain('patchpad-mac-midi')
    const api = origin + '/api/mac-midi'
    const post = (headers: Record<string, string>, data: object = {}) =>
      request.post(api, {
        headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-Patchpad-Midi': key, ...headers },
        data,
      })
    expect((await request.get(api)).status()).toBe(403)
    expect((await post({ Origin: 'https://example.org' })).status()).toBe(403)
    expect((await post({ 'Sec-Fetch-Site': 'cross-site' })).status()).toBe(403)
    expect((await post({ 'X-Patchpad-Midi': 'expired' })).status()).toBe(403)
    expect((await post({ 'X-Forwarded-Host': 'example.org' })).status()).toBe(403)
    expect((await post({ Forwarded: 'for=127.0.0.1' })).status()).toBe(403)
    for (const uid of ['-5', -2147483649, 2147483648, 1.5, null]) {
      expect((await post({}, { uid })).status()).toBe(400)
    }
    expect(calls).toBe(0)
    expect((await post({})).status()).toBe(200)
    expect(calls).toBe(1)
  } finally {
    app.close()
    app.closeAllConnections()
  }
})
