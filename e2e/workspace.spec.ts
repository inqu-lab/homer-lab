import { test, expect } from '@playwright/test'
test('dashboard in Swedish, live isolation, meter periods, dashboard settings and command palette', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.metric strong')).toHaveText(['80', '52', '36', '4'])
  await expect(page.getByText('Syntetiska data')).toBeVisible()
  await expect(page.locator('canvas')).toBeVisible()
  await page.getByText('7 d', { exact: true }).click()
  await expect(page.getByText('7 d', { exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByText('Anpassa', { exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hemstatus' }).uncheck()
  await page.getByText('Spara', { exact: true }).click()
  await expect(page.locator('#status')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.metric')).toHaveCount(4)
  await expect(page.locator('#status')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await page.locator('dialog input').fill('Tibber')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toContainText('measure_power')
  await page.keyboard.press('Escape')
  await page.locator('.mode').click()
  await page.getByText('Homey Pro · skrivskyddad').click()
  await expect(page.getByText(/Homey är frånkopplad/)).toBeVisible()
  await expect(page.locator('.metric strong')).toHaveText(['—', '—', '—', '—'])
  await expect(page.locator('main')).not.toContainText('Tibber')
  await page.locator('.mode').click()
  await page.getByText('Demo · syntetiska data').click()
  await expect(page.locator('.metric strong').first()).toHaveText('80')
})
test('stream pause, filtering, bookmarking, state and incident recording', async ({ page }) => {
  await page.goto('/#monitor')
  await page.getByText('Pausa', { exact: true }).click()
  await page.getByPlaceholder('Sök händelser').fill('Tibber')
  await expect(page.locator('.event').first()).toContainText('Tibber')
  await page.locator('.event').first().click()
  await page.getByText('Bokmärke', { exact: true }).click()
  await expect(page.locator('dialog .lucide-bookmark')).toHaveAttribute('fill', 'currentColor')
  await page.getByText('Visa tidpunkt').click()
  await expect(page.locator('table')).toContainText('measure_power')
  await expect(page.getByRole('button', { name: 'Välj tid på täckningslinjen' })).toBeVisible()
  await page.getByLabel('Jämför').check()
  await expect(page.locator('table')).toContainText('synthetic')
  await page.goto('/#incidents')
  await page.getByText('Något gick fel').click()
  await expect(page.locator('textarea')).toHaveValue('')
  await page.locator('textarea').fill('Check TV lamp')
  await page.getByText('Spara anteckning').click()
  await expect(page.locator('option').first()).toContainText('Check TV lamp')
  await page.getByRole('combobox', { name: 'Jämför med' }).selectOption({ index: 1 })
  await expect(page.locator('main table')).toContainText('measure_power')
})
test('version diff, documentation notes and language toggle', async ({ page }) => {
  await page.goto('/#versions')
  await expect(page.locator('table')).toContainText('/cards/low/args/value')
  await page.goto('/#docs')
  await page.locator('textarea').fill('Example notes')
  await page.getByText('Spara anteckningar').click()
  await expect
    .poll(async () => (await (await page.request.get('/api/demo/overview')).json()).settings.notes)
    .toBe('Example notes')
  await page.goto('/#settings')
  await page.locator('main select').selectOption('en')
  await expect(page.locator('h1')).toHaveText('Settings')
  await page.reload()
  await expect(page.getByText('Language', { exact: true })).toBeVisible()
})
test('all pages render, including at tablet and phone widths', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  for (const width of [1440, 820, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const id of [
      'dashboard',
      'monitor',
      'timeline',
      'devices',
      'variables',
      'machine',
      'incidents',
      'versions',
      'docs',
      'integrations',
      'settings',
      'health',
      'assistant',
      'explorer',
      'analyzer',
      'dependencies',
      'diagnostics',
      'simulation',
      'energy',
      'climate',
      'lighting',
      'cleaning',
      'presence',
      'twin',
      'shadow',
    ]) {
      await page.goto('/#' + id)
      await expect(page.locator('main h1')).toBeVisible()
      await page.waitForTimeout(100)
      const excess = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect.soft(excess, id + ' at ' + width).toBeLessThan(3)
    }
  }
  expect(errors).toEqual([])
})
test('assistant provides local conflict evidence and version archives download', async ({ page }) => {
  await page.goto('/#assistant')
  await page.getByText('Finns det konflikter?', { exact: true }).click()
  await page.getByText('Sök svar', { exact: true }).click()
  await expect(page.locator('main .details')).toContainText('TV-lampa')
  await page.goto('/#versions')
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: /ZIP/ }).first().click()
  expect((await downloaded).suggestedFilename()).toMatch(/\.zip$/)
})
