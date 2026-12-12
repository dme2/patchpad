import { test, expect } from '@playwright/test'

test('waits for an advancing sample clock before presenting an active recording', async ({ page }) => {
  await page.addInitScript(() => {
    const Real = window.AudioContext
    window.AudioContext = class extends Real {
      private ready = performance.now() + 500
      get currentTime() {
        return performance.now() < this.ready ? 0 : super.currentTime
      }
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Record', exact: true }).click()
  await page.waitForTimeout(180)
  await expect(page.getByRole('button', { name: 'Stop recording' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible()
  await page.keyboard.down('s')
  await page.waitForTimeout(230)
  await page.keyboard.up('s')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.clip-roll rect')).toHaveCount(29)
})
