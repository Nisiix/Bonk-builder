import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { FOOTER_TEXT } from '../../src/ui/footer'

const INDEX = 'file://' + fileURLToPath(new URL('../../dist/index.html', import.meta.url))

const VIEWPORTS = [
  { name: 'telefono', width: 375, height: 812 },
  { name: 'desktop', width: 1440, height: 900 },
]

for (const vp of VIEWPORTS) {
  test(`smoke da file:// a ${vp.width}×${vp.height}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height })
    const urls: string[] = []
    const errors: string[] = []
    page.on('request', r => urls.push(r.url()))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    page.on('pageerror', e => errors.push(String(e)))

    await page.goto(INDEX)
    await page.getByRole('button', { name: /Bulbasaur/ }).first().click()
    await page.getByRole('button', { name: /^✓? ?Danno massimo/ }).click()
    await page.getByRole('button', { name: 'Calcola la build migliore' }).click()

    await expect(page.locator('.build-section').first()).toBeVisible({ timeout: 3000 })
    expect(await page.locator('.plan-step').count()).toBeGreaterThanOrEqual(1)

    await expect(page.locator('footer')).toContainText(FOOTER_TEXT)
    expect(await page.locator('img').count()).toBe(0)

    const bad = urls.filter(u => !/^(file:|data:|blob:)/.test(u))
    expect(bad).toEqual([])

    if (vp.width === 375) {
      const fits = await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth)
      expect(fits).toBe(true)
    }
    expect(errors).toEqual([])
  })
}
