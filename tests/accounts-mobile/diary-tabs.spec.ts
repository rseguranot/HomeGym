import 'fake-indexeddb/auto'
import { expect, test, type Page } from '@playwright/test'
import { build } from 'esbuild'
import type { FoodSend } from '../../src/integration/account-food'
import { breakfast, ready, setup } from '../integration/account-food-fixture'

declare const diaryLab: typeof import('../../src/integration/food')
declare const transport: FoodSend

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

async function openPair(page: Page, remote: FoodSend, locks: 'native' | 'missing' | 'denied') {
  const context = page.context()
  const script = await build({
    entryPoints: ['src/integration/food.ts'], bundle: true, format: 'iife', globalName: 'diaryLab', write: false,
    define: { 'import.meta.env': JSON.stringify({ MODE: 'lab' }) },
  })
  const other = await context.newPage()
  await context.exposeFunction('transport', remote)
  // El servidor es el de la prueba en memoria. Solo se comparten el origen
  // y el almacenamiento real de estas dos páginas del navegador.
  const origin = 'http://127.0.0.1:4538/'
  await context.route(origin, route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }))
  for (const tab of [page, other]) {
    await tab.goto(origin)
    if (locks !== 'native') await tab.evaluate(denied => {
      const value = denied ? {
        async request() { throw new DOMException('Turno no disponible', 'SecurityError') },
      } : undefined
      Object.defineProperty(navigator, 'locks', { configurable: true, value })
    }, locks === 'denied')
    await tab.addScriptTag({ content: script.outputFiles[0].text })
  }
  return other
}

async function observeQueue(page: Page) {
  await page.evaluate(() => {
    const read = IDBObjectStore.prototype.get
    let count = 0
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'plans') document.body.dataset.reads = String(++count)
      return read.call(this, key)
    }
  })
}

const scenarios = [
  ['normal', 'dos pestañas reconectan el diario sin repetir los envíos'],
  ['lost', 'otra pestaña continúa el diario tras perder la primera respuesta'],
  ['fallback', 'dos pestañas sin Web Locks comparten los tres envíos'],
  ['denied', 'la denegación de Web Locks no impide recuperar la cola'],
  ['closed', 'cerrar la pestaña antes del acuse permite que otra continúe el diario'],
  ['abandoned', 'sin Web Locks se recupera el turno de una pestaña cerrada antes del acuse'],
] as const

for (const [mode, title] of scenarios) {
  test(title, async ({ page }) => {
    const forced = mode === 'closed' || mode === 'abandoned'
    const fallback = mode === 'fallback' || mode === 'abandoned' || mode === 'denied'
    const { source, send } = await setup()
    const accepted = gate()
    const receipt = gate()
    const writes: number[] = []
    const remote: FoodSend = async cmd => {
      if (cmd.type !== 'saveMeal') return send(cmd)
      writes.push(cmd.revision)
      if (cmd.revision !== 0 || forced) return send(cmd)
      // En el caso concurrente la primera escritura todavía no existe en
      // el servidor. La otra pestaña no debe adelantarse ni enviarla otra vez.
      const saved = mode === 'lost' ? await send(cmd) : undefined
      accepted.release()
      await receipt.wait
      if (saved) throw new Error('Respuesta interrumpida')
      return send(cmd)
    }
    const other = await openPair(page, remote, mode === 'denied' ? 'denied' : fallback ? 'missing' : 'native')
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

    const sync = (tab: Page) => tab.evaluate(async ({ src, pause }) => {
      const food = await diaryLab.loadFood(src, async command => {
        const result = await transport(command)
        if (pause && command.type === 'saveMeal' && command.revision === 0) {
          // El servidor aceptó el cambio. Cerrar la página antes de que
          // HomeGym procese la respuesta, sin bloquear el canal de Playwright.
          document.body.dataset.accepted = 'true'
          await new Promise<void>(() => {})
        }
        return result
      })
      if (food.status !== 'ready') throw new Error('Faltan porciones')
      return { diary: food.diary, conflicts: food.conflicts.length, pending: food.pending.length }
    }, { src: source, pause: forced && tab === page })
    let closing = false
    const first = sync(page).catch(error => {
      if (closing && String(error).includes('closed')) return undefined
      if (mode !== 'lost' || !String(error).includes('Respuesta interrumpida')) throw error
      return undefined
    })
    try {
      if (forced) await expect(page.locator('body')).toHaveAttribute('data-accepted', 'true')
      else await Promise.race([accepted.wait, first])
      if (fallback) await observeQueue(other)
      const second = sync(other)
      if (fallback) {
        // Esperar hasta que la segunda página haya consultado la cola compartida.
        await expect.poll(() => other.evaluate(() => Number(document.body.dataset.reads ?? 0))).toBeGreaterThan(1)
      } else {
        await expect.poll(() => other.evaluate(async () => (await navigator.locks.query()).pending?.length)).toBe(1)
      }
      if (forced) {
        closing = true
        await page.close()
      }
      receipt.release()
      if (mode === 'lost') {
        expect(await first).toBeUndefined()
        await page.close()
      }
      const [left, right] = await Promise.all([first, second])
      expect(writes).toEqual([0, 1, 2])
      const { diary } = await send({ type: 'readDiary' })
      expect(diary?.entries).toHaveLength(3)
      expect(right).toEqual({ diary, conflicts: 0, pending: 0 })
      if (!forced && mode !== 'lost') expect(left).toEqual(right)
    } finally {
      receipt.release()
    }
  })
}

// La otra pestaña debe recuperar los tres cambios tanto si la primera petición
// quedó en el dispositivo como si la cuenta la guardó y se perdió el acuse.
const changes = ['add', 'edit', 'remove'] as const
const names = { add: 'el alta', edit: 'la corrección', remove: 'la eliminación' }
for (const first of changes) {
  for (const stage of ['antes', 'después'] as const) {
    test(`cola mixta sin Web Locks · cierre ${stage} de guardar ${names[first]} en la cuenta`, async ({ page }) => {
      const { source, send, food } = await setup()
      const one = ready(await food.confirm(breakfast(food), true))
      const initial = ready(await one.confirm(breakfast(one, 1), true)).diary
      const writes: { revision: number; mode: string; id: string }[] = []
      const other = await openPair(page, async cmd => {
        if (cmd.type === 'saveMeal') writes.push({ revision: cmd.revision, mode: cmd.mode, id: cmd.meal.id })
        if (cmd.type === 'removeMeal') writes.push({ revision: cmd.revision, mode: 'remove', id: cmd.mealId })
        return send(cmd)
      }, 'missing')

      const order = [first, ...changes.filter(mode => mode !== first)]
      const expected = await page.evaluate(async ({ source, order }) => {
        await diaryLab.loadFood(source, transport)
        let state = await diaryLab.loadFood(source, async () => { throw new TypeError('Sin red') })
        if (state.status !== 'ready') throw new Error('Faltan porciones')
        const [edited, removed] = state.diary.entries
        for (const mode of order) {
          if (state.status !== 'ready') throw new Error('Faltan porciones')
          if (mode === 'remove') state = await state.remove(removed.id)
          else {
            const review = mode === 'edit'
              ? state.review({ ...edited, title: 'Plato corregido', estimatedKcal: 245 }, 'edit')
              : state.review({ ...state.draft(state.plan.agenda.days[2].meals[0].id),
                  estimatedKcal: 300, ingredientsVerified: true })
            state = await state.confirm(review, true)
          }
        }
        if (state.status !== 'ready') throw new Error('Faltan porciones')
        return { diary: state.diary, writes: state.pending.map(item =>
          ({ revision: item.revision, mode: item.mode, id: item.meal.id })) }
      }, { source, order })
      expect(expected.writes.map(item => item.mode)).toEqual(order)

      const interrupted = page.evaluate(async ({ source, stage }) => {
        const pause = async () => {
          document.body.dataset.paused = stage
          await new Promise<void>(() => {})
        }
        await diaryLab.loadFood(source, async cmd => {
          if (cmd.type !== 'saveMeal' && cmd.type !== 'removeMeal') return transport(cmd)
          // Ya está marcada la operación en IndexedDB. La pausa se hace en
          // la página que se cerrará para no bloquear el transporte de la otra.
          if (stage === 'antes') await pause()
          const receipt = await transport(cmd)
          await pause()
          return receipt
        })
      }, { source, stage }).catch(error => String(error))
      await expect(page.locator('body')).toHaveAttribute('data-paused', stage)
      await observeQueue(other)
      const resume = () => other.evaluate(async source => {
        const state = await diaryLab.loadFood(source, transport)
        if (state.status !== 'ready') throw new Error('Faltan porciones')
        return { diary: state.diary, pending: state.pending, conflicts: state.conflicts }
      }, source)
      const resumed = resume()
      await expect.poll(() => other.evaluate(() => Number(document.body.dataset.reads ?? 0))).toBeGreaterThan(1)
      const accepted = stage === 'antes' ? 0 : 1
      expect(writes).toEqual(expected.writes.slice(0, accepted))
      expect((await send({ type: 'readDiary' })).diary?.revision).toBe(initial.revision + accepted)
      await page.close()
      expect(await interrupted).toMatch(/closed/)
      const final = { diary: expected.diary, pending: [], conflicts: [] }
      expect(await resumed).toEqual(final)
      // Comprobar la cola persistida en una nueva lectura y detectar reenvíos tardíos.
      expect(await resume()).toEqual(final)
      expect(writes).toEqual(expected.writes)
      expect((await send({ type: 'readDiary' })).diary).toEqual(expected.diary)
    })
  }
}
