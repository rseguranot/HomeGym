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
