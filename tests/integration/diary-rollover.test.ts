import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextWeek } from '../../src/domain/next-week'
import { readPendingMeals } from '../../src/integration/account-food'
import { deleteFoodProfile, loadFood } from '../../src/integration/food'
import { withLocalMeals } from '../../src/integration/food-export'
import { example } from '../domain/example'
import { breakfast, offline, ready, setup } from './account-food-fixture'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => vi.unstubAllGlobals())

async function week() {
  const { source, send, food } = await setup()
  const snapshot = source.view.snapshot!
  const { monday } = nextWeek(snapshot)
  const network = vi.fn(send)
  const writes = () => network.mock.calls.flatMap(([cmd]) =>
    cmd.type === 'saveMeal' || cmd.type === 'removeMeal' ? [cmd] : [])
  const rows = () => readPendingMeals(snapshot.profile.id)
  const advance = async () => {
    const { view } = await send({ type: 'advanceWeek', revision: snapshot.revision, monday, answers: example })
    const next = { mode: 'account', view } as const
    const review = await loadFood(next, network)
    expect(review.status).toBe('review')
    return { next, review }
  }
  return { source, send, food, monday, network, writes, rows, advance }
}

it('se puede revisar y descartar la corrección anterior sin confirmar porciones de la nueva semana', async () => {
  const { source, send, food, network, writes, rows, advance } = await week()
  const synced = ready(await food.confirm(breakfast(food), true))
  const cached = ready(await loadFood(source, offline))
  const edit = cached.review({ ...cached.diary.entries[0], title: 'Corrección del lunes anterior' }, 'edit')
  const local = ready(await cached.confirm(edit, true))
  const { next, review } = await advance()
  expect(review).toMatchObject({ recordedSlots: 0, confirmedMeals: [], conflicts: local.pending })
  expect(review).not.toHaveProperty('diary')
  expect(await loadFood(next, network, true)).toMatchObject({ conflicts: [] })
  const reopened = await loadFood(next, offline)
  expect(reopened.conflicts).toEqual(local.pending)
  const exported = await withLocalMeals(next.view, await send({ type: 'export' }))
  expect(exported.pendingMeals).toMatchObject([{ mode: 'edit', title: edit.draft.title }])
  const cleared = await reopened.dismissPending(local.pending[0].key)
  expect(cleared).toMatchObject({ status: 'review', conflicts: [], recordedSlots: 0 })
  expect(await rows()).toEqual([])
  expect((await send({ type: 'readDiary' })).diary).toEqual(synced.diary)
  expect(writes()).toEqual([])
})

it('conserva una eliminación y un alta anteriores al corregir y sincronizar registros nuevos sin red', async () => {
  const { source, send, food, network, writes, rows, monday, advance } = await week()
  const synced = ready(await food.confirm(breakfast(food), true))
  const cached = ready(await loadFood(source, offline))
  const removed = ready(await cached.remove(synced.diary.entries[0].id))
  const old = ready(await removed.confirm(breakfast(removed, 1), true))
  const original = await rows()
  const { next, review } = await advance()
  const current = ready(await review.change({ type: 'portions', portions: 1 }))
  expect(current.conflicts).toEqual(old.pending)
  expect(current.diary).toEqual(synced.diary)
  expect(current.day(monday).entries).toEqual([])
  const local = ready(await loadFood(next, offline))
  expect(local.allowOfflineSave).toBe(true)
  const first = ready(await local.confirm(breakfast(local, 0, 'Nuevo lunes'), true))
  const second = ready(await first.confirm(breakfast(first, 1, 'Nuevo martes'), true))
  const only = ready(await second.remove(first.pending[0].meal.id))
  const edit = only.review({ ...only.pending[0].meal, title: 'Martes corregido' }, 'edit')
  const edited = ready(await only.confirm(edit, true))
  expect(edited.conflicts).toEqual(old.pending)
  expect(edited.pending).toMatchObject([{ revision: synced.diary.revision, meal: { title: edit.draft.title } }])
  const result = ready(await loadFood(next, network))
  expect(result.pending).toEqual([])
  expect(result.diary).toEqual(edited.diary)
  expect((await send({ type: 'readDiary' })).diary?.entries).toEqual([
    synced.diary.entries[0], edited.pending[0].meal,
  ])
  expect(writes()).toMatchObject([{ type: 'saveMeal', revision: 1, foodScope: { monday } }])
  expect(await rows()).toEqual(original)
  const remaining = ready(await result.dismissPending(old.pending[1].key))
  expect(remaining.conflicts).toEqual([old.pending[0]])
  expect(remaining.diary).toEqual(result.diary)
})

it.each(['antes', 'después'])('un traslado %s del cambio de semana no impide anotar comidas nuevas sin red', async orden => {
  const { source, send, food, monday, network, writes, rows } = await week()
  const saved = ready(await food.confirm(breakfast(food), true))
  const cached = ready(await loadFood(source, offline))
  const deletion = ready(await cached.remove(saved.diary.entries[0].id))
  const old = ready(await deletion.confirm(breakfast(deletion, 1, 'Plato anterior'), true))
  const { view } = await send({ type: 'addHousehold', name: 'Sur' })
  const householdId = view.family!.households.find(home => home.name === 'Sur')!.id
  const move = () => send({ type: 'move', memberId: saved.diary.profileId, householdId })

  if (orden === 'antes') await move()
  const advanced = await send({ type: 'advanceWeek', revision: source.view.snapshot!.revision, monday, answers: example })
  const next = { mode: 'account' as const, view: (orden === 'después' ? await move() : advanced).view }
  const review = await loadFood(next, network)
  expect(review.status).toBe('review')
  expect(review.conflicts).toEqual(old.pending)
  expect(writes()).toEqual([])

  const current = ready(await review.change({ type: 'portions', portions: 1 }))
  expect(current.allowOfflineSave).toBe(true)
  expect(current.diary).toEqual(saved.diary)
  const fresh = ready(await loadFood(next, offline))
  const local = ready(await fresh.confirm(breakfast(fresh, 0, 'Plato nuevo'), true))
  expect(local.conflicts).toEqual(old.pending)
  const synced = ready(await loadFood(next, network))
  expect(synced.pending).toEqual([])
  expect(synced.day(monday).entries).toMatchObject([{ title: 'Plato nuevo' }])
  expect(writes()).toMatchObject([{ type: 'saveMeal', revision: saved.diary.revision, foodScope: { householdId, monday } }])
  expect((await rows()).map(item => item.key)).toEqual(old.pending.map(item => item.key))
  const result = await synced.dismissPending(old.pending[0].key)
  expect(result.conflicts).toEqual([old.pending[1]])
  expect((await send({ type: 'readDiary' })).diary?.entries).toEqual([saved.diary.entries[0], local.pending[0].meal])
  expect(writes()).toHaveLength(1)
})

it('volver al hogar de origen en la misma semana mantiene el conflicto de la revisión anterior', async () => {
  const { source, send, network, writes } = await week()
  const cached = ready(await loadFood(source, offline))
  const local = ready(await cached.confirm(breakfast(cached), true))
  const { view } = await send({ type: 'addHousehold', name: 'Sur' })
  const memberId = cached.diary.profileId
  const other = view.family!.households.find(home => home.name === 'Sur')!.id
  await send({ type: 'move', memberId, householdId: other })
  const returned = await send({ type: 'move', memberId, householdId: local.pending[0].scope.householdId })
  const current = ready(await loadFood({ mode: 'account', view: returned.view }, network))
  expect(current.conflicts).toEqual(local.pending)
  expect(current.allowOfflineSave).toBe(false)
  expect(current.diary.entries).toEqual([])
  expect(writes()).toEqual([])
})

it('un menú de catorce días no reutiliza el ID de una copia anterior del mismo turno', async () => {
  const { source, food, monday, advance, network, rows, writes } = await week()
  const start = food.plan.agenda.monday
  await food.change({ type: 'period', period: { start, days: 14 } })
  const cached = ready(await loadFood(source, offline))
  const planned = cached.day(monday).planned[0]
  const review = cached.review({ ...cached.draft(planned.id), estimatedKcal: 200, ingredientsVerified: true })
  const old = ready(await cached.confirm(review, true))
  const { next, review: current } = await advance()
  await current.change({ type: 'portions', portions: 1 })
  const fresh = ready(await loadFood(next, offline))
  const confirmed = breakfast(fresh, 0, 'Nuevo registro')
  expect(confirmed.draft.id).not.toBe(old.pending[0].meal.id)
  await fresh.confirm(confirmed, true)
  const result = ready(await loadFood(next, network))
  expect(result.conflicts).toEqual(old.pending)
  expect(result.day(monday).entries).toMatchObject([{ title: confirmed.draft.title }])
  expect(writes()).toHaveLength(1)
  expect(await rows()).toMatchObject([{ key: old.pending[0].key }])
})

it('un conflicto nuevo bloquea solo su secuencia y una vista anterior no puede descartar otro cambio', async () => {
  const { source, rows, network, writes, advance, send, monday } = await week()
  const cached = ready(await loadFood(source, offline))
  const old = ready(await cached.confirm(breakfast(cached), true))
  const { next, review } = await advance()
  const current = ready(await review.change({ type: 'portions', portions: 1 }))
  const fresh = ready(await loadFood(next, offline))
  const one = ready(await fresh.confirm(breakfast(fresh), true))
  const two = ready(await one.confirm(breakfast(one, 1), true))
  const { profileId, ...meal } = two.pending[0].meal
  expect(profileId).toBe(current.diary.profileId)
  await send({ type: 'saveMeal', revision: 0, confirmed: true, mode: 'add', foodScope: two.pending[0].scope,
    meal: { ...meal, title: 'Desayuno desde el otro equipo' } })
  const conflicts = ready(await loadFood(next, network))
  expect(conflicts.conflicts).toEqual([...old.pending, ...two.pending])
  expect(conflicts.day(monday).entries).toMatchObject([{ title: 'Desayuno desde el otro equipo' }])
  expect(conflicts.allowOfflineSave).toBe(false)
  const [prior, ...blocked] = await rows()
  expect(prior.blocked).toBeUndefined()
  expect(blocked).toMatchObject([{ blocked: true }, { blocked: true }])
  await expect(review.dismissPending(two.pending[0].key)).rejects.toThrow('Revisa los pendientes')
  await expect(old.remove(old.pending[0].meal.id)).rejects.toThrow('cambió')
  const cleared = ready(await conflicts.dismissPending(old.pending[0].key))
  expect(cleared.conflicts).toEqual(two.pending)
  expect(await rows()).toEqual(blocked)
  expect(writes()).toEqual([])
})

it('la baja invalida la revisión de otra semana y evita que reaparezca al entrar de nuevo', async () => {
  const { source, rows, network, advance } = await week()
  const cached = ready(await loadFood(source, offline))
  const old = ready(await cached.confirm(breakfast(cached), true))
  const { next, review } = await advance()
  await deleteFoodProfile(old.diary.profileId)
  await expect(review.dismissPending(old.pending[0].key)).rejects.toThrow('cambió')
  expect(await rows()).toEqual([])
  expect((await loadFood(next, network)).conflicts).toEqual([])
})

it('si el otro equipo ya confirmó el mismo plato, retira el pendiente antes de pedir porciones', async () => {
  const { source, send, rows, writes, advance } = await week()
  const cached = ready(await loadFood(source, offline))
  const local = ready(await cached.confirm(breakfast(cached), true))
  const { profileId, ...meal } = local.pending[0].meal
  expect(profileId).toBe(source.view.snapshot!.profile.id)
  await send({ type: 'saveMeal', revision: 0, meal, confirmed: true, mode: 'add', foodScope: local.pending[0].scope })
  const { review } = await advance()
  expect(await rows()).toEqual([])
  expect(review).toMatchObject({ conflicts: [], recordedSlots: 0 })
  expect(writes()).toEqual([])
})
