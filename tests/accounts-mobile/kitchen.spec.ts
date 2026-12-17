import { test, expect } from '@playwright/test'
import { build } from 'esbuild'

declare const kitchenLab: typeof import('../integration/kitchen-lab')

test('dos cuentas autorizan solo su semana, coinciden en las compras y pueden retirarse', async ({
  page,
  browser,
  browserName,
}) => {
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4197 : 4196)
  const script = await build({
    entryPoints: ['tests/integration/kitchen-lab.ts'],
    bundle: true,
    format: 'iife',
    globalName: 'kitchenLab',
    write: false,
    define: { 'import.meta.env': JSON.stringify({ MODE: 'lab' }) },
  })
  const guest = await browser.newPage()
  try {
    for (const current of [page, guest]) {
      await current.goto(origin)
      await current.getByText('Entrar al laboratorio').waitFor()
      await current.addScriptTag({ content: script.outputFiles[0].text })
    }
    const token = await page.evaluate(() => kitchenLab.create())
    await guest.evaluate((value) => kitchenLab.accept(value), token)
    expect(await page.evaluate(() => kitchenLab.authorize(1))).toBe(1)
    expect(await page.evaluate(() => kitchenLab.projection())).toBeUndefined()
    expect(await guest.evaluate(() => kitchenLab.authorize(1.5))).toBe(1)
    const first = await page.evaluate(() => kitchenLab.projection())
    const second = await guest.evaluate(() => kitchenLab.projection())
    expect(first?.shopping.general.length).toBeGreaterThan(0)
    expect(first?.shopping).toEqual(second?.shopping)
    expect(first?.cooking).toEqual(second?.cooking)
    expect(first?.cooking).toHaveLength(4)
    expect(first!.cooking.every((dish) => dish.portions === 2.5 && dish.slot === 'Cena')).toBe(true)
    expect(first!.personal[0].meals).toHaveLength(5)
    expect(second!.personal[0].meals).toHaveLength(4)
    expect(JSON.stringify(first)).not.toMatch(
      /@example|allergies|estimatedKcal|professionalAvoid|diary/,
    )
    expect(await guest.evaluate(() => kitchenLab.withdraw())).toBe(2)
    expect(await page.evaluate(() => kitchenLab.projection())).toBeUndefined()
  } finally {
    await guest.close()
  }
})
