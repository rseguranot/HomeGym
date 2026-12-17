import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyDiary, planMenu, profileMenu, reviewMeal, type ConfirmedMeal, type FoodDiary } from '../../src/food'
import { diaryStore as store } from '../../src/food/diary-store'
import { first, second, week } from './fixtures'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const empty = emptyDiary(first.id)
const meal: ConfirmedMeal = {
  id: 'comida-1', profileId: first.id, date: '2026-12-28', slot: 'Merienda de la mañana',
  title: 'Mandarina', source: 'text', ingredientsVerified: true, portions: 1, estimatedKcal: 50,
  ingredients: [{ ingredient: 'mandarina', quantity: 1, unit: 'unidad' }],
}
const remote: FoodDiary = { profileId: first.id, revision: 84, entries: [meal] }

describe('Sincronización del diario local por perfil', () => {
  it('recarga las 35 comidas de la semana importadas desde vacío sin copiar la revisión remota', async () => {
    const menu = planMenu({ period: week, profiles: [first] })
    const entries = profileMenu(menu, first.id).flatMap(({ date, meals }) =>
      meals.map(({ id, slot }) => ({ ...meal, id, slot, date })))
    const saved = await store.reconcile(empty, { ...remote, entries })
    expect(saved).toEqual({ ...empty, revision: 35, entries })
    expect(await store.read(first.id)).toEqual(saved)
  })

  it('reemplaza todas las entradas y admite cambios y bajas con una revisión remota menor', async () => {
    const other = { ...meal, id: 'comida-2', date: '2026-12-29' }
    const entries = [meal, other]
    const saved = await store.reconcile(empty, { ...remote, entries })
    expect(saved).toEqual({ ...empty, revision: 2, entries })
    expect(await store.read(first.id)).toEqual(saved)
    const edited = { ...other, portions: 0.5, estimatedKcal: 25 }
    const next = await store.reconcile(saved, { ...remote, revision: 1, entries: [edited] })
    expect(next).toEqual({ ...empty, revision: 3, entries: [edited] })
    const cleared = await store.reconcile(next, empty)
    expect(cleared).toEqual({ ...empty, revision: 4 })
    expect(await store.read(first.id)).toEqual(cleared)
  })

  it('omite escrituras si solo cambian la revisión remota o el orden de las propiedades', async () => {
    const writes = vi.spyOn(IDBObjectStore.prototype, 'put')
    expect(await store.reconcile(empty, { ...empty, revision: 99 })).toEqual(empty)
    const saved = await store.confirm(first, reviewMeal(empty, first, meal), true)
    const { title, ...rest } = meal
    const reordered = {
      title, ...rest,
      ingredients: [{ unit: 'unidad' as const, quantity: 1, ingredient: 'mandarina' }],
    }
    expect(await store.reconcile(saved, { ...remote, entries: [reordered] })).toEqual(saved)
    expect(writes).toHaveBeenCalledTimes(1)
  })

  it('captura ambas copias al iniciar y guarda solo campos de comidas confirmadas, sin metadatos remotos', async () => {
    const local = { ...empty }
    const item = { ...meal.ingredients[0], note: 'adjunto de prueba' }
    const extra = { ...meal, ingredients: [item], image: 'foto de prueba', transcript: 'voz de prueba' }
    const input = { ...remote, remoteRevision: 84, entries: [extra] }
    const pending = store.reconcile(local, input)
    local.revision = 5
    extra.title = 'Cambio posterior'
    item.quantity = 5
    const saved = await pending
    expect(saved).toStrictEqual({ ...empty, revision: 1, entries: [meal] })
    const db = await openDB('homegym-food-diary', 1)
    try {
      expect(await db.get('diaries', first.id)).toStrictEqual(saved)
    } finally {
      db.close()
    }
  })

  it('rechaza perfiles mezclados, revisiones y comidas inválidas en ambas copias', async () => {
    const saved = await store.reconcile(empty, remote)
    await expect(store.reconcile(saved, emptyDiary(second.id))).rejects.toThrow(/perfil/)
    await expect(store.reconcile({ ...empty, profileId: '' }, remote)).rejects.toThrow(/perfil/)
    for (const invalid of [
      { ...remote, revision: -1 }, { ...remote, revision: 0.5 }, { ...remote, revision: 0 },
      { ...remote, entries: [meal, meal] },
      { ...remote, entries: [{ ...meal, profileId: second.id }] },
      { ...remote, entries: [{ ...meal, ingredientsVerified: false }] },
      { ...remote, entries: [{ ...meal, portionUncertain: true }] },
      { ...remote, entries: [{ ...meal, estimatedKcal: NaN }] },
      { ...remote, entries: [{ ...meal, ingredients: [{ ...meal.ingredients[0], quantity: 0 }] }] },
    ]) {
      await expect(store.reconcile(saved, invalid)).rejects.toThrow()
      await expect(store.reconcile(invalid, remote)).rejects.toThrow()
    }
    expect(await store.read(first.id)).toEqual(saved)
    expect(await store.read(second.id)).toEqual(emptyDiary(second.id))
  })

  it('no pierde una edición local ni acepta una copia obsoleta aunque llegue el mismo contenido', async () => {
    const saved = await store.reconcile(empty, remote)
    const edit = reviewMeal(saved, first, { ...meal, estimatedKcal: 45 }, 'edit')
    const current = await store.confirm(first, edit, true)
    await expect(store.reconcile(saved, empty)).rejects.toThrow(/cambió/)
    await expect(store.reconcile(saved, current)).rejects.toThrow(/cambió/)
    await expect(store.reconcile({ ...saved, revision: current.revision }, empty)).rejects.toThrow(/cambió/)
    expect(await store.read(first.id)).toEqual(current)
  })

  it('serializa dos sustituciones distintas de una misma revisión entre pestañas', async () => {
    const attempts = await Promise.allSettled([
      store.reconcile(empty, remote),
      store.reconcile(empty, { ...remote, entries: [{ ...meal, id: 'comida-2' }] }),
    ])
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.find(result => result.status === 'rejected')).toMatchObject({
      reason: { message: expect.stringMatching(/cambió/) },
    })
    const saved = await store.read(first.id)
    expect(saved.revision).toBe(1)
    expect(saved.entries).toHaveLength(1)
  })

  it('si se aborta la escritura, conserva la copia anterior y permite reintentar con su revisión', async () => {
    const saved = await store.reconcile(empty, remote)
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key)
      this.transaction.abort()
      return request
    })
    await expect(store.reconcile(saved, empty)).rejects.toThrow(/almacenamiento/)
    expect(await store.read(first.id)).toEqual(saved)
    expect(await store.reconcile(saved, empty)).toEqual({ ...empty, revision: 2 })
  })

  it('respeta el borrado de una comida y la baja del perfil incluso si ambas copias están vacías', async () => {
    const saved = await store.reconcile(empty, remote)
    const removed = await store.remove(first.id, meal.id, saved.revision)
    await expect(store.reconcile(saved, remote)).rejects.toThrow(/cambió/)
    await store.deleteProfile(first.id)
    await expect(store.reconcile(removed, remote)).rejects.toThrow(/cambió/)
    await expect(store.reconcile(removed, empty)).rejects.toThrow(/cambió/)
    const clean = await store.read(first.id)
    expect(clean).toEqual({ ...empty, revision: removed.revision + 1 })
    expect(await store.reconcile(clean, empty)).toEqual(clean)
  })

  it('una baja simultánea nunca deja comidas restauradas', async () => {
    const [sync, removal] = await Promise.allSettled([store.reconcile(empty, remote), store.deleteProfile(first.id)])
    expect(removal.status).toBe('fulfilled')
    if (sync.status === 'rejected') expect(sync.reason.message).toMatch(/cambió/)
    await expect(store.reconcile(empty, remote)).rejects.toThrow(/cambió/)
    expect((await store.read(first.id)).entries).toEqual([])
  })
})
