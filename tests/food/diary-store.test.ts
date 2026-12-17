import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  emptyDiary, foodDay, plannedDraft, planMenu, profileMenu, reviewMeal,
  type FoodDiary, type MealDraft,
} from '../../src/food'
import { diaryStore as store } from '../../src/food/diary-store'
import { first, second, together, week } from './fixtures'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const menu = planMenu({ period: week, profiles: [first, second], shared: [together] })
const breakfast = profileMenu(menu, first.id)[0].meals[0]
const draft: MealDraft = {
  ...plannedDraft(menu, first.id, breakfast.id), ingredientsVerified: true, estimatedKcal: 100,
}
const empty = emptyDiary(first.id)
const initial = reviewMeal(empty, first, draft)
const save = () => store.confirm(first, initial, true)
const edit = (diary: FoodDiary, estimatedKcal = 75) =>
  reviewMeal(diary, first, { ...draft, estimatedKcal }, 'edit')

describe('Diario local por perfil', () => {
  it('solo guarda la confirmación explícita y recupera el consumo una vez al reabrir la base', async () => {
    const writes = vi.spyOn(IDBObjectStore.prototype, 'put')
    expect(await store.read(first.id)).toEqual(empty)
    expect(await store.confirm(first, initial, false)).toEqual(empty)
    await expect(store.confirm(first, initial, 'sí' as never)).rejects.toThrow(/confirma/i)
    expect(writes).not.toHaveBeenCalled()
    const saved = await save()
    expect(saved).toEqual({ profileId: first.id, revision: 1, entries: [draft] })
    vi.resetModules()
    const { diaryStore: reopened } = await import('../../src/food/diary-store')
    expect(await reopened.read(first.id)).toEqual(saved)
    expect(await reopened.confirm(first, structuredClone(initial), true)).toEqual(saved)
    expect(writes).toHaveBeenCalledTimes(1)
    expect(foodDay(saved, menu, draft.date).estimatedKcal).toBe(100)
  })

  it('no persiste adjuntos ni recoge cambios del borrador posteriores a la confirmación', async () => {
    const item = { ...draft.ingredients[0], note: 'Solo para la revisión' }
    const photo = { ...draft, source: 'photo' as const, ingredients: [item], image: 'FOTO', transcript: 'VOZ' }
    const pending = reviewMeal(empty, first, photo)
    const request = store.confirm(first, pending, true)
    Object.assign(pending.draft, { title: 'Cambio tardío', estimatedKcal: 1 })
    Object.assign(pending.draft.ingredients[0], { quantity: 7 })
    const expected = { ...draft, source: 'photo', ingredients: [draft.ingredients[0]] }
    const saved = await request
    expect(saved.entries).toEqual([expected])
    Object.assign(saved.entries[0], { title: 'Cambio en la copia devuelta' })
    expect((await store.read(first.id)).entries).toEqual([expected])
  })

  it('vuelve a evaluar ingredientes, porción y restricciones y descarta una revisión incompleta', async () => {
    const photo = reviewMeal(empty, first, { ...draft, source: 'photo', portionUncertain: true })
    expect(await store.confirm(first, photo, false)).toEqual(empty)
    await expect(store.confirm(first, photo, true)).rejects.toThrow(/revisión/)
    for (const changes of [
      { portionUncertain: true }, { portions: 0 }, { ingredientsVerified: false },
      { estimatedKcal: NaN }, { ingredients: [] }, { date: '2026-02-30' },
      { ingredients: [{ ingredient: 'desconocido', unit: 'g' as const, quantity: 10 }] },
    ]) {
      const altered = { ...initial, draft: { ...draft, ...changes } }
      await expect(store.confirm(first, altered, true)).rejects.toThrow()
    }
    const restricted = { ...first, professionalAvoid: [draft.ingredients[0].ingredient] }
    await expect(store.confirm(restricted, initial, true)).rejects.toThrow(/revisión/)
    expect(await store.read(first.id)).toEqual(empty)
    const saved = await save()
    await expect(store.confirm(restricted, edit(saved), true)).rejects.toThrow(/revisión/)
    expect(await store.read(first.id)).toEqual(saved)
  })

  it('rechaza identificadores vacíos, fuentes y revisiones inválidas sin cambiar el diario', async () => {
    await expect(store.read('  ')).rejects.toThrow(/perfil/)
    await expect(store.deleteProfile('')).rejects.toThrow(/perfil/)
    await expect(store.confirm({ ...first, id: '' }, initial, true)).rejects.toThrow(/perfil/)
    await expect(store.remove(first.id, ' ', 0)).rejects.toThrow(/comida/)
    const invalid = { ...initial, draft: { ...draft, source: 'otro' as never } }
    await expect(store.confirm(first, invalid, true)).rejects.toThrow(/comida/)
    for (const revision of [-1, 0.5, 1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(store.confirm(first, { ...initial, revision }, true)).rejects.toThrow(/revisión/i)
      await expect(store.remove(first.id, draft.id, revision)).rejects.toThrow(/revisión|cambió/i)
    }
    expect(await store.read(first.id)).toEqual(empty)
  })

  it('aísla el mismo ID de ingesta entre perfiles del mismo hogar y rechaza revisiones cruzadas', async () => {
    const ownDraft = { ...draft, profileId: second.id, estimatedKcal: 130 }
    const other = reviewMeal(emptyDiary(second.id), second, ownDraft)
    await expect(store.confirm(first, other, true)).rejects.toThrow(/perfil/)
    await expect(store.confirm(second, initial, true)).rejects.toThrow(/perfil/)
    const [a, b] = await Promise.all([save(), store.confirm(second, other, true)])
    expect(a.entries).toEqual([draft])
    expect(b.entries).toEqual([ownDraft])
    await store.remove(first.id, draft.id, a.revision)
    expect(await store.read(second.id)).toEqual(b)
    await store.deleteProfile(first.id)
    expect(await store.read(second.id)).toEqual(b)
    expect((await store.read(first.id)).entries).toEqual([])
  })
})

describe('Revisiones y concurrencia del diario', () => {
  it('serializa confirmaciones, ediciones y eliminaciones duplicadas sin duplicar efectos', async () => {
    const writes = vi.spyOn(IDBObjectStore.prototype, 'put')
    const [saved, duplicate] = await Promise.all([save(), save()])
    expect(saved).toEqual(duplicate)
    const checked = edit(saved)
    const [edited, retry] = await Promise.all([store.confirm(first, checked, true), store.confirm(first, checked, true)])
    expect(edited).toEqual(retry)
    expect(edited.revision).toBe(2)
    expect(foodDay(edited, menu, draft.date).estimatedKcal).toBe(75)
    await expect(save()).rejects.toThrow(/cambió/)
    const remove = () => store.remove(first.id, draft.id, edited.revision)
    const [deleted, repeated] = await Promise.all([remove(), remove()])
    expect(deleted).toEqual(repeated)
    expect(deleted).toEqual({ ...empty, revision: 3 })
    const day = foodDay(deleted, menu, draft.date)
    expect(day.estimatedKcal).toBe(0)
    expect(day.pending).toContainEqual(breakfast)
    expect(writes).toHaveBeenCalledTimes(3)
    await expect(store.confirm(first, checked, true)).rejects.toThrow(/cambió/)
    await expect(save()).rejects.toThrow(/cambió/)
    expect(await store.read(first.id)).toEqual(deleted)
  })

  it('dos altas distintas con la misma revisión exigen revisar la segunda sobre el resultado actual', async () => {
    const dinner = { ...draft, id: 'cena', slot: 'Cena', estimatedKcal: 200 }
    const attempts = await Promise.allSettled([save(), store.confirm(first, reviewMeal(empty, first, dinner), true)])
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.find(result => result.status === 'rejected')).toMatchObject({
      reason: { message: expect.stringMatching(/cambió/) },
    })
    const current = await store.read(first.id)
    expect(current.entries).toHaveLength(1)
    const pending = current.entries[0].id === draft.id ? dinner : draft
    const both = await store.confirm(first, reviewMeal(current, first, pending), true)
    expect(both.revision).toBe(2)
    expect(foodDay(both, menu, draft.date).estimatedKcal).toBe(300)
    expect(await save()).toEqual(both)
  })

  it('una edición y un borrado simultáneos no se sobrescriben', async () => {
    const saved = await save()
    const results = await Promise.allSettled([
      store.remove(first.id, draft.id, saved.revision), store.confirm(first, edit(saved), true),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({
      reason: { message: expect.stringMatching(/cambió/) },
    })
    const last = await store.read(first.id)
    expect(last.revision).toBe(2)
    expect(last.entries).toEqual(results[0].status === 'fulfilled' ? [] : [{ ...draft, estimatedKcal: 75 }])
  })

  it('un borrado antiguo no quita una corrección ni una nueva ingesta con el mismo ID', async () => {
    const saved = await save()
    const edited = await store.confirm(first, edit(saved), true)
    await expect(store.remove(first.id, draft.id, saved.revision)).rejects.toThrow(/cambió/)
    const deleted = await store.remove(first.id, draft.id, edited.revision)
    const newMeal = await store.confirm(first, reviewMeal(deleted, first, draft), true)
    await expect(store.remove(first.id, draft.id, edited.revision)).rejects.toThrow(/cambió/)
    expect(await store.read(first.id)).toEqual(newMeal)
  })
})

describe('Eliminación del perfil y errores de almacenamiento', () => {
  it('elimina el contenido y conserva solo una revisión que bloquea las confirmaciones antiguas al recargar', async () => {
    const saved = await save()
    const correction = edit(saved)
    await store.deleteProfile(first.id)
    const db = await openDB('homegym-food-diary', 1)
    try {
      expect(await db.get('diaries', first.id)).toBe(saved.revision + 1)
    } finally {
      db.close()
    }
    vi.resetModules()
    const { diaryStore: reopened } = await import('../../src/food/diary-store')
    const clean = await reopened.read(first.id)
    expect(clean).toEqual({ ...empty, revision: saved.revision + 1 })
    await expect(reopened.confirm(first, initial, true)).rejects.toThrow(/cambió/)
    await expect(reopened.confirm(first, correction, true)).rejects.toThrow(/cambió/)
    const fresh = await reopened.confirm(first, reviewMeal(clean, first, draft), true)
    await expect(reopened.remove(first.id, draft.id, saved.revision)).rejects.toThrow(/cambió/)
    expect(await reopened.read(first.id)).toEqual(fresh)
  })

  it('invalida revisiones previas incluso si el perfil aún no tenía registros', async () => {
    await store.deleteProfile(first.id)
    await expect(save()).rejects.toThrow(/cambió/)
    const pending = reviewMeal(await store.read(first.id), first, draft)
    await store.deleteProfile(first.id)
    await expect(store.confirm(first, pending, true)).rejects.toThrow(/cambió/)
    expect((await store.read(first.id)).entries).toEqual([])
  })

  it('el borrado de perfil concurrente con una confirmación siempre deja el diario vacío', async () => {
    const [addition, removal] = await Promise.allSettled([save(), store.deleteProfile(first.id)])
    expect(removal.status).toBe('fulfilled')
    if (addition.status === 'rejected') expect(addition.reason.message).toMatch(/cambió/)
    await expect(save()).rejects.toThrow(/cambió/)
    expect((await store.read(first.id)).entries).toEqual([])
  })

  it('una escritura abortada conserva el registro y su revisión para reintentarlo', async () => {
    const saved = await save()
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key)
      this.transaction.abort()
      return request
    })
    const pending = edit(saved)
    await expect(store.confirm(first, pending, true)).rejects.toThrow(/almacenamiento/)
    expect(await store.read(first.id)).toEqual(saved)
    const updated = await store.confirm(first, pending, true)
    expect(updated.revision).toBe(saved.revision + 1)
    expect(updated.entries[0].estimatedKcal).toBe(75)
  })

  it('nunca devuelve ni sobrescribe una fila con perfil cruzado, registros duplicados o datos corruptos', async () => {
    const saved = await save()
    const db = await openDB('homegym-food-diary', 1)
    try {
      for (const invalid of [
        { ...saved, profileId: second.id }, { ...saved, revision: -1 },
        { ...saved, entries: [{ ...draft, profileId: second.id }] },
        { ...saved, entries: [{ ...draft, date: '2026-02-30' }] },
        { ...saved, entries: [{ ...draft, source: 'externo' }] },
        { ...saved, entries: [{ ...draft, ingredients: [{ ...draft.ingredients[0], quantity: -1 }] }] },
        { ...saved, entries: [{ ...draft, estimatedKcal: NaN }] },
        { ...saved, revision: 2, entries: [draft, draft] },
      ]) {
        await db.put('diaries', invalid, first.id)
        await expect(store.read(first.id)).rejects.toThrow()
        await expect(store.confirm(first, edit(saved), true)).rejects.toThrow()
        expect(await db.get('diaries', first.id)).toEqual(invalid)
      }
    } finally {
      db.close()
    }
  })

  it('importa sin abrir IndexedDB y comunica que no está disponible al intentar usarlo', async () => {
    vi.stubGlobal('indexedDB', undefined)
    vi.resetModules()
    const { diaryStore } = await import('../../src/food/diary-store')
    await expect(diaryStore.read(first.id)).rejects.toThrow(/almacenamiento local/)
    await expect(diaryStore.confirm(first, initial, true)).rejects.toThrow(/almacenamiento local/)
  })
})
