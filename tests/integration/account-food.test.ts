import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import { AccountRejection, type AccountCommand } from '../../src/contracts/accounts'
import { deleteFoodProfile, loadFood, type FoodState } from '../../src/integration/food'
import { withLocalMeals } from '../../src/integration/food-export'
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

function breakfast(state: ReturnType<typeof ready>, day = 0, title = 'Desayuno de prueba') {
  const mealId = state.plan.agenda.days[day].meals[0].id
  return state.review({ ...state.draft(mealId), title, estimatedKcal: 250, ingredientsVerified: true })
}

it('conserva varias altas sin red, solo tras confirmar y sin enviar entradas desde la vista previa', async () => {
  const { source, send, food } = await setup()
  const first = ready(await loadFood(source, offline))
  const review = breakfast(first)
  const untouched = ready(await first.confirm(review, false))
  expect(untouched.pending).toHaveLength(0)
  const one = ready(await first.confirm(review, true))
  expect(one.day(review.draft.date).estimatedKcal).toBe(250)
  expect(one.pending).toHaveLength(1)
  expect(one.pending[0].localOnly).toBe(true)
  const again = ready(await loadFood(source, offline))
  const two = ready(await again.confirm(breakfast(again, 1), true))
  expect(two.pending).toHaveLength(2)
  await loadFood(source, send, true)
  expect((await send({ type: 'readDiary' })).diary?.entries).toHaveLength(0)
  const network = vi.fn(send)
  const current = ready(await loadFood(source, network))
  expect(current.pending).toHaveLength(0)
  expect(current.conflicts).toHaveLength(0)
  expect(current.diary).toEqual(two.diary)
  expect(network.mock.calls.flatMap(([cmd]) => cmd.type === 'saveMeal' ? [cmd.revision] : [])).toEqual([0, 1])
  expect(ready(await loadFood(source, offline)).diary).toEqual(current.diary)
  expect((await send({ type: 'readDiary' })).diary?.entries).toHaveLength(2)
  expect(food.diary.entries).toHaveLength(0)
})

it('corrige y retira altas locales en orden sin enviar versiones intermedias ni saltar revisiones', async () => {
  const { source, send } = await setup()
  const first = ready(await loadFood(source, offline))
  const one = ready(await first.confirm(breakfast(first), true))
  const two = ready(await one.confirm(breakfast(one, 1), true))
  const [a, b] = two.diary.entries
  const stale = one.review({ ...a, title: 'Revisión anterior' }, 'edit')
  await expect(one.confirm(stale, true)).rejects.toThrow('cambió')
  const edit = two.review({ ...b, title: 'Desayuno revisado', estimatedKcal: 180 }, 'edit')
  const newer = ready(await two.confirm(edit, true))
  expect(newer.day(b.date).estimatedKcal).toBe(180)
  expect(newer.pending).toHaveLength(2)
  await expect(two.remove(b.id)).rejects.toThrow('cambió')
  const last = ready(await newer.remove(a.id))
  expect(last.diary.revision).toBe(1)
  expect(last.day(a.date).estimatedKcal).toBe(0)
  expect(last.pending).toMatchObject([{ revision: 0, meal: { title: 'Desayuno revisado' } }])
  await expect(newer.remove(b.id)).rejects.toThrow('cambió')
  expect(ready(await loadFood(source, offline)).diary).toEqual(last.diary)
  const network = vi.fn(send)
  const synced = ready(await loadFood(source, network))
  expect(synced.diary).toEqual(last.diary)
  expect(network.mock.calls.flatMap(([cmd]) => cmd.type === 'saveMeal' || cmd.type === 'removeMeal' ? [cmd] : []))
    .toMatchObject([{ type: 'saveMeal', mode: 'add', revision: 0, meal: { title: 'Desayuno revisado' } }])
  const cached = ready(await loadFood(source, offline))
  await expect(cached.remove(b.id)).rejects.toThrow('conexión')
  await expect(cached.confirm(cached.review({ ...b, title: 'Tardío' }, 'edit'), true)).rejects.toThrow('conexión')
})

it('un envío en curso bloquea cambios desde una copia local anterior incluso si se pierde la respuesta', async () => {
  const { source, send } = await setup()
  const first = ready(await loadFood(source, offline))
  const one = ready(await first.confirm(breakfast(first), true))
  const [meal] = one.diary.entries
  let sent = false
  const pending = ready(await loadFood(source, async cmd => {
    if (sent) return offline()
    const result = await send(cmd)
    if (cmd.type === 'saveMeal') {
      sent = true
      await expect(one.remove(meal.id)).rejects.toThrow('cambió')
      return offline()
    }
    return result
  }))
  expect(sent).toBe(true)
  expect(pending.pending).toMatchObject([{ localOnly: false }])
  await expect(pending.remove(meal.id)).rejects.toThrow('conexión')
  const cached = ready(await loadFood(source, offline))
  await expect(cached.confirm(cached.review({ ...meal, title: 'Corrección local' }, 'edit'), true))
    .rejects.toThrow('conexión')
  const final = ready(await loadFood(source, send))
  expect(final.diary.entries).toEqual([meal])
  expect(final.pending).toHaveLength(0)
})

it('si se pierden el acuse y la comprobación, consulta antes de volver a enviar', async () => {
  const { source, send } = await setup()
  let unavailable = false
  const flaky = vi.fn(async (command: AccountCommand) => {
    if (unavailable) return offline()
    const result = await send(command)
    if (command.type === 'saveMeal') {
      unavailable = true
      return offline()
    }
    return result
  })
  const start = ready(await loadFood(source, flaky))
  const pending = ready(await start.confirm(breakfast(start), true))
  expect(pending.pending).toHaveLength(1)
  expect(pending.pending[0].localOnly).toBe(false)
  await expect(pending.remove(pending.pending[0].meal.id)).rejects.toThrow('conexión')
  unavailable = false
  const result = ready(await loadFood(source, flaky))
  expect(result.diary.entries).toHaveLength(1)
  expect(result.pending).toHaveLength(0)
  expect(flaky.mock.calls.filter(([cmd]) => cmd.type === 'saveMeal')).toHaveLength(1)
})

it('no pisa otro dispositivo ni publica las siguientes comidas de una secuencia en conflicto', async () => {
  const { source, send, food } = await setup()
  const first = ready(await loadFood(source, offline))
  const one = ready(await first.confirm(breakfast(first), true))
  await one.confirm(breakfast(one, 1), true)
  await food.confirm(breakfast(food, 0, 'Otro registro'), true)
  const network = vi.fn(send)
  const result = ready(await loadFood(source, network))
  expect(result.diary.entries).toMatchObject([{ title: 'Otro registro' }])
  expect(result.conflicts).toHaveLength(2)
  const next = ready(await result.dismissPending(result.conflicts[0].key))
  expect(next.conflicts).toHaveLength(1)
  const clean = ready(await next.dismissPending(next.conflicts[0].key))
  expect(clean.conflicts).toHaveLength(0)
  expect(network.mock.calls.some(([cmd]) => cmd.type === 'saveMeal' || cmd.type === 'removeMeal')).toBe(false)
  expect(clean.diary.entries).toEqual(result.diary.entries)
})

it('un cambio del menú impide la sincronización y una baja retira la cola y las vistas anteriores', async () => {
  const { source, send, food } = await setup()
  const first = ready(await loadFood(source, offline))
  await first.confirm(breakfast(first), true)
  const newer = ready(await food.change({ type: 'portions', portions: 1.5 }))
  expect(newer.conflicts).toHaveLength(1)
  expect((await send({ type: 'readDiary' })).diary?.entries).toHaveLength(0)
  await deleteFoodProfile(food.plan.profile.id)
  await expect(first.confirm(breakfast(first, 1), true)).rejects.toThrow('cambió')
  const reopened = ready(await loadFood(source, send))
  expect(reopened.conflicts).toHaveLength(0)
  expect(reopened.pending).toHaveLength(0)
  expect(reopened.diary.entries).toHaveLength(0)
})

it('dos consultas simultáneas del mismo dispositivo comparten el envío de una sola alta', async () => {
  const { source, send } = await setup()
  const first = ready(await loadFood(source, offline))
  await first.confirm(breakfast(first), true)
  const network = vi.fn(async (cmd: AccountCommand) => {
    if (cmd.type === 'saveMeal') await new Promise(resolve => setTimeout(resolve, 15))
    return send(cmd)
  })
  const [left, right] = await Promise.all([loadFood(source, network), loadFood(source, network)])
  expect(ready(left).diary.entries).toHaveLength(1)
  expect(ready(right).diary).toEqual(ready(left).diary)
  expect(network.mock.calls.filter(([cmd]) => cmd.type === 'saveMeal')).toHaveLength(1)
})

it('si otra lectura guarda el acuse antes de cerrar, permite otra alta sin red y no duplica la anterior', async () => {
  const { source, send } = await setup()
  const first = ready(await loadFood(source, offline))
  const one = ready(await first.confirm(breakfast(first), true))
  const { profileId, ...meal } = one.pending[0].meal
  await send({ type: 'saveMeal', meal, mode: 'add', revision: 0, confirmed: true, foodScope: one.pending[0].scope })
  // La vista previa actualiza la caché del diario sin despachar pendientes.
  await loadFood(source, send, true)
  const cached = ready(await loadFood(source, offline))
  expect(cached.pending).toHaveLength(0)
  expect(cached.diary.profileId).toBe(profileId)
  const second = ready(await cached.confirm(breakfast(cached, 1), true))
  expect(second.pending).toHaveLength(1)
  const network = vi.fn(send)
  expect(ready(await loadFood(source, network)).diary).toEqual(second.diary)
  expect(network.mock.calls.flatMap(([cmd]) => cmd.type === 'saveMeal' ? [cmd.revision] : [])).toEqual([1])
})

it('si cambia el diario durante el envío, muestra el estado nuevo y retiene la copia local', async () => {
  const { source, send, food } = await setup()
  const first = ready(await loadFood(source, offline))
  await first.confirm(breakfast(first), true)
  const network = vi.fn(async (cmd: AccountCommand) => {
    if (cmd.type === 'saveMeal') {
      await food.confirm(breakfast(food, 1, 'Otro equipo'), true)
      throw new AccountRejection(409, 'Cambió el diario')
    }
    return send(cmd)
  })
  const latest = ready(await loadFood(source, network))
  expect(latest.diary.entries).toMatchObject([{ title: 'Otro equipo' }])
  expect(latest.conflicts).toHaveLength(1)
  expect(latest.pending).toHaveLength(0)
  expect(ready(await loadFood(source, network)).conflicts).toHaveLength(1)
  expect(network.mock.calls.filter(([cmd]) => cmd.type === 'saveMeal')).toHaveLength(1)
})

it.each([401, 403])('conserva las altas sin enviarlas si se deniega la sesión con %s', async status => {
  const { source, send } = await setup()
  const first = ready(await loadFood(source, offline))
  await first.confirm(breakfast(first), true)
  const rejected = vi.fn(async (cmd: AccountCommand) => {
    if (cmd.type === 'readDiary') throw new AccountRejection(status, 'Sesión no disponible')
    return send(cmd)
  })
  await expect(loadFood(source, rejected)).rejects.toThrow('Sesión no disponible')
  expect(rejected.mock.calls.some(([cmd]) => cmd.type === 'saveMeal')).toBe(false)
  expect(ready(await loadFood(source, offline)).pending).toHaveLength(1)
  expect(ready(await loadFood(source, send)).diary.entries).toHaveLength(1)
})

it('exporta pendientes del titular sin tocar la cola y omite los acuses perdidos ya guardados', async () => {
  const { source, send, food } = await setup()
  const first = ready(await loadFood(source, offline))
  const one = ready(await first.confirm(breakfast(first), true))
  await one.confirm(breakfast(one, 1, 'Segundo desayuno'), true)
  const download = async () => withLocalMeals(source.view, await send({ type: 'export' }))
  const before = await download()
  expect(before.pendingMeals).toMatchObject([{ title: 'Desayuno de prueba' }, { title: 'Segundo desayuno' }])
  expect(Object.keys((before.pendingMeals as object[])[0])).toEqual([
    'id', 'profileId', 'date', 'slot', 'source', 'title', 'portions', 'estimatedKcal', 'ingredients',
  ])
  expect(before).not.toHaveProperty('diary')
  expect(ready(await loadFood(source, offline)).pending).toHaveLength(2)
  const { profileId, ...meal } = one.pending[0].meal
  expect(profileId).toBe(food.plan.profile.id)
  await send({ type: 'saveMeal', meal, mode: 'add', revision: 0, confirmed: true, foodScope: one.pending[0].scope })
  expect((await download()).pendingMeals).toMatchObject([{ title: 'Segundo desayuno' }])
  expect(ready(await loadFood(source, send)).diary.entries).toHaveLength(2)
  expect(await download()).not.toHaveProperty('pendingMeals')
})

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

it('una respuesta anterior conserva el menú y la despensa ya sincronizados en otra pestaña', async () => {
  const { source, send, food } = await setup()
  const before = await send({ type: 'readFood' })
  const breakfast = food.plan.agenda.days[0].meals[0]
  const title = food.alternatives(breakfast.id)[0].title
  const stock = { householdId: food.plan.profile.householdId,
    pantry: [{ ingredient: 'tomate', quantity: 80, unit: 'g' as const }] }

  let previousRead = true
  const late = ready(await loadFood(source, async command => {
    if (command.type !== 'readFood' || !previousRead) return send(command)
    previousRead = false
    const edited = ready(await food.change({ type: 'replace', mealId: breakfast.id, title }))
    await edited.saveStock(stock)
    return before
  }))

  expect(late.draft(breakfast.id).title).toBe(title)
  expect(late.inventory.stock).toMatchObject(stock)
  expect(late.offline).toBe(false)
  expect(ready(await loadFood(source, offline)).inventory.stock).toMatchObject(stock)
  const changed = ready(await late.change({ type: 'portion', mealId: breakfast.id, portions: 2 }))
  expect(changed.day(food.plan.agenda.monday).planned[0]).toMatchObject({ title, portions: 2 })
})

it('una respuesta anterior no abre el menú si la copia más reciente ya pertenece a la semana siguiente', async () => {
  const { source, send } = await setup()
  const snapshot = source.view.snapshot!
  const { monday } = nextWeek(snapshot)
  await expect(loadFood(source, async command => {
    const previous = await send(command)
    if (command.type === 'readFood') {
      const { view } = await send({ type: 'advanceWeek', revision: snapshot.revision, monday, answers: example })
      const next = await loadFood({ mode: 'account', view }, send)
      await next.change({ type: 'portions', portions: 1 })
    }
    return previous
  })).rejects.toThrow('cambió')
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
