import 'fake-indexeddb/auto'
import { expect, test, type Page } from '@playwright/test'
import { build } from 'esbuild'
import type { FoodSend } from '../../src/integration/account-food'
import { setup } from '../integration/account-food-fixture'

declare const diaryLab: typeof import('../../src/integration/food')
declare const transport: FoodSend

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

for (const close of [false, true]) {
  test(close ? 'otra pestaña continúa el diario tras perder la primera respuesta'
    : 'dos pestañas reconectan el diario sin repetir los envíos', async ({ context, page }) => {
    const { source, send } = await setup()
    const script = await build({
      entryPoints: ['src/integration/food.ts'], bundle: true, format: 'iife', globalName: 'diaryLab', write: false,
      define: { 'import.meta.env': JSON.stringify({ MODE: 'lab' }) },
    })
    const other = await context.newPage()
    const accepted = gate()
    const receipt = gate()
    const writes: number[] = []
    const remote: FoodSend = async cmd => {
      const result = await send(cmd)
      if (cmd.type === 'saveMeal') {
        writes.push(cmd.revision)
        if (cmd.revision === 0) {
          accepted.release()
          await receipt.wait
          if (close) throw new Error('Respuesta interrumpida')
        }
      }
      return result
    }
    await context.exposeFunction('transport', remote)
    // El servidor es el de la prueba en memoria. Solo se comparten el origen
    // y el almacenamiento real de estas dos páginas del navegador.
    const origin = 'http://127.0.0.1:4538/'
    await context.route(origin, route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }))
    for (const tab of [page, other]) {
      await tab.goto(origin)
      await tab.addScriptTag({ content: script.outputFiles[0].text })
    }
    await page.evaluate(async src => {
      await diaryLab.loadFood(src, transport)
      let food = await diaryLab.loadFood(src, async () => { throw new TypeError('Sin red') })
      for (const day of food.plan.agenda.days.slice(0, 3)) {
        if (food.status !== 'ready') throw new Error('Faltan porciones')
        const review = food.review({
          ...food.draft(day.meals[0].id), estimatedKcal: 250, ingredientsVerified: true,
        })
        food = await food.confirm(review, true)
      }
      if (food.status !== 'ready' || food.pending.length !== 3) throw new Error('Faltan comidas pendientes')
    }, source)

    const sync = (tab: Page) => tab.evaluate(async src => {
      const food = await diaryLab.loadFood(src, transport)
      if (food.status !== 'ready') throw new Error('Faltan porciones')
      return { diary: food.diary, conflicts: food.conflicts.length, pending: food.pending.length }
    }, source)
    const first = sync(page).catch(error => {
      if (!close || !String(error).includes('Respuesta interrumpida')) throw error
      return undefined
    })
    try {
      await accepted.wait
      const second = sync(other)
      // Asegurar que la segunda pestaña ya intenta sincronizar antes de soltar la primera.
      await expect.poll(() => other.evaluate(async () => (await navigator.locks.query()).pending?.length)).toBe(1)
      receipt.release()
      if (close) {
        expect(await first).toBeUndefined()
        await page.close()
      }
      const [left, right] = await Promise.all([first, second])
      expect(writes).toEqual([0, 1, 2])
      const { diary } = await send({ type: 'readDiary' })
      expect(diary?.entries).toHaveLength(3)
      expect(right).toEqual({ diary, conflicts: 0, pending: 0 })
      if (!close) expect(left).toEqual(right)
    } finally {
      receipt.release()
    }
  })
}
