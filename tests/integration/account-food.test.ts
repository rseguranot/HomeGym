import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'
import { deleteFoodProfile, loadFood, type FoodState } from '../../src/integration/food'
import { readAccountFood } from '../../src/integration/account-food'
import { example } from '../domain/example'
import { nextWeek } from '../../src/domain/next-week'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => vi.unstubAllGlobals())

async function setup() {
  const store = memoryStore()
  const identity = { sub: 'ana', name: 'Ana', email: 'ana@example.test' }
  const access = { identity, ownerSub: identity.sub, allowTeens: false, now: Date.parse('2026-12-30T14:00:00-04:00') }
  const send = (cmd: AccountCommand) => store.run(tx => execute(tx, access, parseCommand(JSON.stringify(cmd))))
  await send({ type: 'createFamily', name: 'Prueba', household: 'Casa' })
  const draft = await send({ type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
    action: { type: 'generate', answers: example } })
  const { view } = await send({ type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' } })
  const source = { mode: 'account', view } as const
  const initial = await loadFood(source, send)
  const food = ready(await initial.change({ type: 'portions', portions: 1 }))
  return { source, send, food }
}
function ready(food: FoodState) {
  if (food.status !== 'ready') throw new Error('Faltan porciones')
  return food
}
const offline = async () => { throw new TypeError('Sin red') }

it('lleva elecciones del menú extendido al plan nuevo y revalida sus restricciones', async () => {
  const { source, send, food } = await setup()
  const snapshot = source.view.snapshot!
  const plan = nextWeek(snapshot)
  const two = ready(await food.change({ type: 'period', period: { start: snapshot.active!.monday, days: 14 } }))
  const breakfast = two.day(plan.monday).planned[0]
  const standard = plan.days[0].meals[0].title
  const chosen = two.alternatives(breakfast.id).find(recipe => recipe.title !== standard)!
  const edited = ready(await two.change({ type: 'replace', mealId: breakfast.id, title: chosen.title }))
  await edited.change({ type: 'portion', mealId: breakfast.id, portions: 2 })
  const preview = await loadFood({ ...source, view: { ...source.view,
    snapshot: { ...snapshot, active: plan, revision: plan.revision } } }, send, true)
  expect(preview.status).toBe('review')
  expect(preview.plan.agenda.days[0].meals[0].title).toBe(chosen.title)
  expect((await send({ type: 'readFood' })).food?.monday).toBe(snapshot.active!.monday)
  const { view } = await send({ type: 'advanceWeek', revision: snapshot.revision, monday: plan.monday,
    answers: { ...example, dislikedFoods: [chosen.ingredients[0]] } })
  const newSource = { mode: 'account', view } as const
  const current = await loadFood(newSource, send)
  expect(current.status).toBe('review')
  const active = ready(await current.change({ type: 'portions', portions: 1.5 }))
  expect(active.day(plan.monday).planned[0]).toMatchObject({ id: breakfast.id, portions: 2 })
  expect(active.day(plan.monday).planned[0].ingredients).not.toContain(chosen.ingredients[0])
  expect(active.day(plan.monday).entries).toEqual([])
})

it('un cambio de plato en otro navegador invalida la confirmación pendiente en el servidor', async () => {
  const { source, send, food } = await setup()
  const id = food.plan.agenda.days[0].meals[0].id
  const review = food.review({ ...food.draft(id), estimatedKcal: 250, ingredientsVerified: true })
  const other = ready(await loadFood(source, send))
  const title = other.alternatives(id)[0].title
  await other.change({ type: 'replace', mealId: id, title })
  await expect(food.confirm(review, true)).rejects.toMatchObject({ status: 409 })
  expect((await send({ type: 'readDiary' })).diary?.entries).toEqual([])
  expect(ready(await loadFood(source, send)).draft(id).title).toBe(title)
})

it('la copia conserva la despensa sin red, rechaza escrituras y se elimina con la cuenta', async () => {
  const { source, food } = await setup()
  const stock = { householdId: food.plan.profile.householdId,
    pantry: [{ ingredient: 'tomate', quantity: 20, unit: 'g' as const }] }
  await food.saveStock(stock)
  const cached = ready(await loadFood(source, offline))
  expect(cached.offline).toBe(true)
  expect(cached.inventory.stock).toMatchObject(stock)
  await expect(cached.saveStock(stock)).rejects.toThrow('conexión')
  await expect(cached.change({ type: 'portions', portions: 2 })).rejects.toThrow('conexión')
  await deleteFoodProfile(food.plan.profile.id)
  await expect(loadFood(source, offline)).rejects.toThrow('conectarte')
})

it('la vista previa es de solo lectura y una respuesta tardía no deshace una baja', async () => {
  const { source, send, food } = await setup()
  const preview = await loadFood(source, send, true)
  expect(preview.status).toBe('review')
  await expect(preview.change({ type: 'portions', portions: 2 })).rejects.toThrow()
  await expect(readAccountFood(source, async cmd => {
    const data = await send(cmd)
    await deleteFoodProfile(food.plan.profile.id)
    return data
  }, () => {}, false)).rejects.toThrow('cambió')
  await expect(loadFood(source, offline)).rejects.toThrow('conectarte')
})
