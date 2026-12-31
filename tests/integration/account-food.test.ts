import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import { AccountRejection, type AccountCommand } from '../../src/contracts/accounts'
import { deleteFoodProfile, loadFood, type FoodState } from '../../src/integration/food'
import { withLocalMeals } from '../../src/integration/food-export'
import { mealQueue, readAccountFood } from '../../src/integration/account-food'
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
  await expect(cached.remove('ajena')).rejects.toThrow('Vuelve a abrir')
  const update = ready(await cached.confirm(cached.review({ ...b, title: 'Tardío' }, 'edit'), true))
  expect(update.pending).toMatchObject([{ mode: 'edit', revision: 1, localOnly: true }])
  const removed = ready(await update.remove(b.id))
  expect(removed.pending).toMatchObject([{ mode: 'remove', revision: 1, localOnly: true }])
  const restored = ready(await removed.undoRemoval(removed.pending[0].key))
  expect(restored.pending).toMatchObject([{ mode: 'edit', revision: 1, localOnly: true }])
  expect(restored.diary).toEqual(update.diary)
})

async function savedBreakfast() {
  const { source, send, food } = await setup()
  const saved = ready(await food.confirm(breakfast(food), true))
  const [original] = saved.diary.entries
  const cached = ready(await loadFood(source, offline))
  const correction = cached.review({ ...original, title: 'Plato corregido', estimatedKcal: 270 }, 'edit')
  return { source, send, saved, original, cached, correction }
}

it('retira una comida sincronizada sin red, permite deshacer y separa una nueva del mismo turno', async () => {
  const { source, send, cached, original, saved } = await savedBreakfast()
  const first = ready(await cached.remove(original.id))
  expect(first.day(original.date).estimatedKcal).toBe(0)
  expect(first.pending).toMatchObject([{ mode: 'remove', revision: 1, localOnly: true }])
  expect((await send({ type: 'readDiary' })).diary).toEqual(saved.diary)
  const history = await withLocalMeals(source.view, await send({ type: 'export' }))
  expect(history.pendingMeals).toEqual([{ mode: 'remove', id: original.id }])
  const restarted = ready(await loadFood(source, offline))
  expect(restarted.diary.entries).toHaveLength(0)
  const undone = ready(await restarted.undoRemoval(first.pending[0].key))
  expect(undone.diary).toEqual(saved.diary)
  expect(undone.pending).toHaveLength(0)
  const removed = ready(await undone.remove(original.id))
  await expect(restarted.undoRemoval(first.pending[0].key)).rejects.toThrow('cambió')
  const substitute = breakfast(removed, 0, 'Otro desayuno')
  expect(substitute.draft.id).not.toBe(original.id)
  const newer = ready(await removed.confirm(substitute, true))
  expect(newer.pending).toMatchObject([{ mode: 'remove', revision: 1 }, { mode: 'add', revision: 2 }])
  const network = vi.fn(send)
  const synced = ready(await loadFood(source, network))
  expect(synced.diary).toEqual(newer.diary)
  expect(synced.diary.entries).toMatchObject([{ id: substitute.draft.id, title: 'Otro desayuno' }])
  expect(synced.pending).toHaveLength(0)
  expect(network.mock.calls.flatMap(([cmd]) => cmd.type === 'removeMeal' || cmd.type === 'saveMeal' ? [cmd] : []))
    .toMatchObject([
      { type: 'removeMeal', revision: 1, mealId: original.id, foodScope: removed.pending[0].scope },
      { type: 'saveMeal', revision: 2, mode: 'add', meal: { id: substitute.draft.id } },
    ])
})

it('deshacer una eliminación local ajusta las revisiones siguientes sin enviar el borrado', async () => {
  const { source, send, cached, original } = await savedBreakfast()
  const removed = ready(await cached.remove(original.id))
  const added = ready(await removed.confirm(breakfast(removed, 1), true))
  await expect(removed.undoRemoval(removed.pending[0].key)).rejects.toThrow('cambió')
  const restored = ready(await added.undoRemoval(added.pending[0].key))
  expect(restored.pending).toMatchObject([{ mode: 'add', revision: 1 }])
  const network = vi.fn(send)
  const synced = ready(await loadFood(source, network))
  expect(synced.diary.entries).toHaveLength(2)
  expect(synced.diary.entries[0]).toEqual(original)
  expect(network.mock.calls.some(([cmd]) => cmd.type === 'removeMeal')).toBe(false)
})

it.each(['corregida', 'recreada', 'otro original'])('una baja pendiente no elimina una comida con versión distinta (%s)', async change => {
  const { source, send, cached, original } = await savedBreakfast()
  const first = ready(await cached.remove(original.id))
  await first.confirm(breakfast(first, 1), true)
  const { profileId, ...meal } = original
  if (change === 'corregida') {
    await send({ type: 'saveMeal', mode: 'edit', revision: 1, confirmed: true, meal: { ...meal, title: 'Otro equipo' } })
  } else if (change === 'recreada') {
    await send({ type: 'removeMeal', revision: 1, mealId: original.id })
    await send({ type: 'saveMeal', mode: 'add', revision: 2, confirmed: true, meal })
  } else {
    await mealQueue(profileId, 0, () => {}, rows => rows.map(row => row.mode === 'remove'
      ? { ...row, original: { ...row.original, title: 'Otro contenido' } } : row))
  }
  const current = (await send({ type: 'readDiary' })).diary
  const network = vi.fn(send)
  const result = ready(await loadFood(source, network))
  expect(result.diary).toEqual(current)
  expect(result.conflicts).toMatchObject([{ mode: 'remove' }, { mode: 'add' }])
  const remaining = ready(await result.dismissPending(result.conflicts[0].key))
  expect(remaining.conflicts).toHaveLength(1)
  expect(remaining.diary).toEqual(current)
  expect(network.mock.calls.some(([cmd]) => cmd.type === 'removeMeal' || cmd.type === 'saveMeal')).toBe(false)
})

it('elimina sobre el original sin publicar la corrección previa ni sus ingredientes', async () => {
  const { source, send, cached, original, correction } = await savedBreakfast()
  const edited = ready(await cached.confirm(correction, true))
  const removed = ready(await edited.remove(original.id))
  expect(removed.pending).toMatchObject([{ mode: 'remove', revision: 1 }])
  const network = vi.fn(send)
  const result = ready(await loadFood(source, network))
  expect(result.diary).toMatchObject({ entries: [], revision: 2 })
  const changes = network.mock.calls.flatMap(([cmd]) => cmd.type === 'removeMeal' || cmd.type === 'saveMeal' ? [cmd] : [])
  expect(changes).toEqual([{ type: 'removeMeal', revision: 1, mealId: original.id, foodScope: removed.pending[0].scope }])
})

it('un cambio de menú entre la consulta y el borrado retiene la comida sin repetir el intento', async () => {
  const { source, send, cached, original } = await savedBreakfast()
  const removed = ready(await cached.remove(original.id))
  const network = vi.fn(async (cmd: AccountCommand) => {
    if (cmd.type !== 'removeMeal') return send(cmd)
    await send({ type: 'changeFood', ...removed.pending[0].scope, change: { type: 'portions', portions: 2 } })
    await expect(send(cmd)).rejects.toMatchObject({ status: 409 })
    throw new AccountRejection(409, 'El menú cambió')
  })
  const result = ready(await loadFood(source, network))
  expect(result.conflicts).toMatchObject([{ mode: 'remove' }])
  expect(result.diary.entries).toEqual([original])
  expect(ready(await loadFood(source, network)).diary.entries).toEqual([original])
  expect(network.mock.calls.filter(([cmd]) => cmd.type === 'removeMeal')).toHaveLength(1)
})

it('reconoce la baja hecha desde otro dispositivo y omite el pendiente en la descarga', async () => {
  const { source, send, cached, original } = await savedBreakfast()
  await cached.remove(original.id)
  await send({ type: 'removeMeal', revision: 1, mealId: original.id })
  expect(await withLocalMeals(source.view, await send({ type: 'export' }))).not.toHaveProperty('pendingMeals')
  const network = vi.fn(send)
  const current = ready(await loadFood(source, network))
  expect(current.pending).toHaveLength(0)
  expect(current.conflicts).toHaveLength(0)
  expect(current.diary.revision).toBe(2)
  expect(network.mock.calls.some(([cmd]) => cmd.type === 'removeMeal')).toBe(false)
})

it.each(['local', 'en línea'])('si se pierde el acuse del borrado %s, no permite deshacer ni repite el envío', async start => {
  const { source, send, cached, original } = await savedBreakfast()
  let lost = false
  const network = vi.fn(async (cmd: AccountCommand) => {
    if (lost) return offline()
    const saved = await send(cmd)
    if (cmd.type === 'removeMeal') {
      lost = true
      return offline()
    }
    return saved
  })
  const initial = start === 'local' ? cached : ready(await loadFood(source, network))
  const result = ready(await initial.remove(original.id))
  const pending = start === 'local' ? ready(await loadFood(source, network)) : result
  expect(pending.pending).toMatchObject([{ mode: 'remove', localOnly: false }])
  await expect(pending.undoRemoval(pending.pending[0].key)).rejects.toThrow('Revisa')
  if (start === 'local') await expect(result.undoRemoval(result.pending[0].key)).rejects.toThrow('cambió')
  const again = ready(await loadFood(source, offline))
  expect(again.diary.entries).toEqual([])
  lost = false
  const online = ready(await loadFood(source, network))
  expect(online.pending).toHaveLength(0)
  expect(online.diary).toMatchObject({ revision: 2, entries: [] })
  expect(network.mock.calls.filter(([cmd]) => cmd.type === 'removeMeal')).toHaveLength(1)
})

it('conserva la última corrección del original sin red y la entrega antes de la siguiente alta', async () => {
  const { source, send, saved, original, cached, correction } = await savedBreakfast()
  const cancelled = ready(await cached.confirm(correction, false))
  expect(cancelled.pending).toHaveLength(0)
  const first = ready(await cached.confirm(correction, true))
  expect(first.day(original.date).estimatedKcal).toBe(270)
  expect(first.diary.entries).toHaveLength(1)
  expect(first.pending[0]).not.toHaveProperty('original')
  await expect(cached.confirm(correction, true)).rejects.toThrow('cambió')
  const date = first.plan.agenda.days[2].date
  const edit = first.review({ ...first.diary.entries[0], date, title: 'Versión final', estimatedKcal: 280 }, 'edit')
  const newer = ready(await first.confirm(edit, true))
  expect(newer.day(original.date).estimatedKcal).toBe(0)
  expect(newer.day(date).estimatedKcal).toBe(280)
  const meal = ready(await newer.confirm(breakfast(newer, 1), true))
  expect(meal.pending).toMatchObject([{ mode: 'edit', revision: 1 }, { mode: 'add', revision: 2 }])
  expect(ready(await loadFood(source, offline)).diary).toEqual(meal.diary)
  const download = await withLocalMeals(source.view, await send({ type: 'export' }))
  expect(download.diary).toEqual(saved.diary)
  expect(download.pendingMeals).toMatchObject([{ title: 'Versión final', mode: 'edit' }, { estimatedKcal: 250 }])
  expect(JSON.stringify(download.pendingMeals)).not.toContain('original')
  const network = vi.fn(send)
  const synced = ready(await loadFood(source, network))
  expect(synced.pending).toHaveLength(0)
  expect(synced.diary).toEqual(meal.diary)
  const writes = network.mock.calls.flatMap(([cmd]) => cmd.type === 'saveMeal' ? [cmd] : [])
  expect(writes).toMatchObject([
    { revision: 1, mode: 'edit', meal: { id: original.id, date, title: 'Versión final' } },
    { revision: 2, mode: 'add' },
  ])
  expect(writes[0]).not.toHaveProperty('original')
})

it('volver a la comida original retira la corrección y conserva el orden de las altas posteriores', async () => {
  const { source, send, original, cached, correction } = await savedBreakfast()
  const same = ready(await cached.confirm(cached.review(original, 'edit'), true))
  expect(same.pending).toHaveLength(0)
  const first = ready(await cached.confirm(correction, true))
  const next = ready(await first.confirm(breakfast(first, 1), true))
  const undo = ready(await next.confirm(next.review(original, 'edit'), true))
  expect(undo.pending).toMatchObject([{ mode: 'add', revision: 1 }])
  expect(undo.diary.entries[0]).toEqual(original)
  const network = vi.fn(send)
  expect(ready(await loadFood(source, network)).diary).toEqual(undo.diary)
  expect(network.mock.calls.flatMap(([cmd]) => cmd.type === 'saveMeal' ? [cmd.mode] : [])).toEqual(['add'])
})

it.each(['edición', 'borrado', 'original distinto'])('no reemplaza el registro tras %s, incluso con la misma revisión', async change => {
  const { source, send, original, cached, correction } = await savedBreakfast()
  const pending = ready(await cached.confirm(correction, true))
  await pending.confirm(breakfast(pending, 1), true)
  if (change === 'edición') {
    const { profileId, ...meal } = original
    expect(profileId).toBe(cached.plan.profile.id)
    await send({ type: 'saveMeal', mode: 'edit', revision: 1, confirmed: true, meal: { ...meal, title: 'Otro equipo' } })
  } else if (change === 'borrado') {
    await send({ type: 'removeMeal', revision: 1, mealId: original.id })
  } else {
    await mealQueue(original.profileId, 0, () => {}, rows => rows.map(row => row.mode === 'edit'
      ? { ...row, original: { ...row.original, estimatedKcal: 500 } } : row))
  }
  const current = (await send({ type: 'readDiary' })).diary!
  const network = vi.fn(send)
  const conflicts = ready(await loadFood(source, network))
  expect(conflicts.conflicts).toHaveLength(2)
  expect(conflicts.diary).toEqual(current)
  const remaining = ready(await conflicts.dismissPending(conflicts.conflicts[0].key))
  expect(remaining.conflicts).toHaveLength(1)
  expect(remaining.diary).toEqual(current)
  expect(network.mock.calls.some(([cmd]) => cmd.type === 'saveMeal' || cmd.type === 'removeMeal')).toBe(false)
})

it('recupera una corrección tras perder el acuse y la consulta sin enviar un segundo cambio', async () => {
  const { source, send, original } = await savedBreakfast()
  let lost = false
  const network = vi.fn(async (cmd: AccountCommand) => {
    if (lost) return offline()
    const result = await send(cmd)
    if (cmd.type === 'saveMeal') {
      lost = true
      return offline()
    }
    return result
  })
  const online = ready(await loadFood(source, network))
  const edit = online.review({ ...original, title: 'Corrección sin acuse' }, 'edit')
  const unknown = ready(await online.confirm(edit, true))
  expect(unknown.pending).toMatchObject([{ mode: 'edit', localOnly: false }])
  const retry = unknown.review({ ...original, title: 'Otro intento' }, 'edit')
  await expect(unknown.confirm(retry, true)).rejects.toThrow('conexión')
  await expect(unknown.remove(original.id)).rejects.toThrow('conexión')
  lost = false
  const result = ready(await loadFood(source, network))
  expect(result.pending).toHaveLength(0)
  expect(result.diary).toMatchObject({ revision: 2, entries: [{ id: original.id, title: 'Corrección sin acuse' }] })
  expect(network.mock.calls.filter(([cmd]) => cmd.type === 'saveMeal')).toHaveLength(1)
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
