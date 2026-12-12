import { test, expect } from '@playwright/test'
test('renders the ready-to-play desk at desktop, laptop, tablet and mobile widths', async ({
  page,
  browserName,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'MIDI Synth' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [320, 650],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    await page.screenshot({
      path: '.artifacts/' + (browserName === 'chromium' ? '' : browserName + '-') + 'desk-' + width + '.png',
    })
    const bounds = await page
      .locator('.module')
      .evaluateAll((es) => es.map((e) => e.getBoundingClientRect().toJSON()))
    for (const b of bounds) {
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.right).toBeLessThanOrEqual(width)
      if (width >= 950 || (width >= 760 && width > height)) expect(b.bottom).toBeLessThan(height - 66)
    }
    const issues = await page
      .locator('.topbar,.dock,.module,.drum-body,.synth-body,.timeline')
      .evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 20).map((e) => e.className))
    expect(issues).toEqual([])
  }
  expect(errors).toEqual([])
})
