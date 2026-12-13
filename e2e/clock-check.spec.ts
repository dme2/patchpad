import { test, expect } from '@playwright/test'

declare global {
  interface Window {
    sampleClock: { reads: number; ready: boolean }
  }
}

test('waits for an advancing sample clock before presenting an active recording', async ({ page }) => {
  await page.addInitScript(() => {
    const Real = window.AudioContext
    window.sampleClock = { reads: 0, ready: false }
    window.AudioContext = class extends Real {
      get currentTime() {
        window.sampleClock.reads++
        return window.sampleClock.ready ? super.currentTime : 0
      }
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Record', exact: true }).click()
  // Hold the clock still until the engine has checked it more than once,
  // even when starting a browser or audio device takes longer than usual.
  await page.waitForFunction(() => window.sampleClock.reads >= 3)
  await expect(page.getByRole('button', { name: 'Stop recording' })).toHaveCount(0)
  await page.evaluate(() => {
    window.sampleClock.ready = true
  })
  await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible()
  await page.keyboard.down('s')
  await page.waitForTimeout(230)
  await page.keyboard.up('s')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.clip-roll rect')).toHaveCount(29)
})
