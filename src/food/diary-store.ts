import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb'
import { mondayOf } from './calendar'
import { slots, validQuantity, type FoodProfile } from './catalog'
import {
  confirmMeal, emptyDiary, removeMeal, type ConfirmedMeal, type FoodDiary, type MealDraft, type MealReview,
} from './diary'

// Tras borrar un perfil solo se conserva la revisión, sin comidas ni datos del cuestionario.
type AccountCopy = { generation: number; server: FoodDiary }
type Saved = FoodDiary | AccountCopy | number
interface DiaryDB extends DBSchema {
  diaries: { key: string; value: Saved }
}

class DiaryError extends Error {}
const sources = ['menu', 'photo', 'voice', 'text', 'coach']

function validId(value: string) {
  return typeof value === 'string' && value.trim().length > 0
}

function checkProfile(id: string) {
  if (!validId(id)) throw new DiaryError('Falta el perfil del diario.')
}

function checkRevision(revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new DiaryError('Revisión del diario inválida.')
}

// Las restricciones de hoy pueden haber cambiado. Al leer solo se comprueba la integridad del historial.
function validEntry(meal: ConfirmedMeal, profileId: string) {
  if (meal?.profileId !== profileId || !validId(meal.id) || !validId(meal.title) || !validId(meal.date) ||
      !sources.includes(meal.source) || !slots.includes(meal.slot) || !Array.isArray(meal.ingredients) ||
      !meal.ingredients.length || meal.ingredientsVerified !== true ||
      (meal.portionUncertain !== undefined && meal.portionUncertain !== false) ||
      !validQuantity(meal.portions) || !Number.isFinite(meal.estimatedKcal) || meal.estimatedKcal < 0) return false
  try { mondayOf(meal.date) } catch { return false }
  for (const item of meal.ingredients) {
    if (!validId(item?.ingredient) || !validQuantity(item.quantity) ||
        !['g', 'ml', 'unidad'].includes(item.unit)) return false
  }
  return true
}

// Usar los mismos campos y el mismo orden al confirmar y al sincronizar, sin adjuntos ni transcripciones.
function copyMeal(draft: ConfirmedMeal): ConfirmedMeal
function copyMeal(draft: MealDraft): MealDraft
function copyMeal(draft: MealDraft): MealDraft {
  const {
    id, profileId, date, slot, source, title, ingredients, ingredientsVerified, portions, portionUncertain, estimatedKcal,
  } = draft
  return {
    id, profileId, date, slot, source, title, ingredientsVerified, portions, estimatedKcal,
    ...(portionUncertain !== undefined && { portionUncertain }),
    ingredients: Array.from(ingredients, item => {
      if (!validId(item?.ingredient)) throw new DiaryError('Revisa los ingredientes de la comida.')
      return { ingredient: item.ingredient, unit: item.unit, quantity: item.quantity }
    }),
  }
}

function copyDiary(profileId: string, saved: FoodDiary): FoodDiary {
  if (saved?.profileId !== profileId) throw new DiaryError('El diario guardado no coincide con el perfil.')
  checkRevision(saved.revision)
  const { entries } = saved
  if (!Array.isArray(entries) || entries.length > saved.revision) throw new DiaryError('Diario inválido.')
  const ids = new Set<string>()
  const meals: ConfirmedMeal[] = []
  for (const meal of entries) {
    if (!validEntry(meal, profileId) || ids.has(meal.id)) throw new DiaryError('Revisa los registros del diario.')
    ids.add(meal.id)
    meals.push(copyMeal(meal))
  }
  return { profileId, revision: saved.revision, entries: meals }
}

function load(profileId: string, saved: Saved | undefined): FoodDiary {
  if (saved === undefined) return emptyDiary(profileId)
  if (typeof saved === 'number') {
    checkRevision(saved)
    return { ...emptyDiary(profileId), revision: saved }
  }
  if ('server' in saved) return copyDiary(profileId, saved.server)
  return copyDiary(profileId, saved)
}

function cacheGeneration(saved: Saved | undefined) {
  const generation = typeof saved === 'number' ? saved : saved && 'server' in saved ? saved.generation : 0
  checkRevision(generation)
  return generation
}

// Capturar lo revisado antes de esperar a IndexedDB.
function copyReview(profileId: string, review: MealReview): MealReview {
  if (review?.draft?.profileId !== profileId) throw new DiaryError('La comida pertenece a otro perfil.')
  const { draft, mode, revision, issues } = review
  const { id, date, source, title, ingredients, portionUncertain } = draft
  checkRevision(revision)
  if ((mode !== 'add' && mode !== 'edit') || !Array.isArray(issues) || !validId(id) || !validId(title) ||
      typeof date !== 'string' || !sources.includes(source) ||
      !Array.isArray(ingredients) || (portionUncertain !== undefined && typeof portionUncertain !== 'boolean')) {
    throw new DiaryError('Revisa los datos de la comida.')
  }
  return { mode, revision, issues: [...issues], projectedKcal: review.projectedKcal, draft: copyMeal(draft) }
}

type Mode = 'readonly' | 'readwrite'
async function transact<M extends Mode, T>(
  mode: M, run: (tx: IDBPTransaction<DiaryDB, ['diaries'], M>) => Promise<T>,
): Promise<T> {
  let db: IDBPDatabase<DiaryDB> | undefined
  try {
    db = await openDB<DiaryDB>('homegym-food-diary', 1, {
      upgrade(database) { database.createObjectStore('diaries') },
    })
    const tx = db.transaction('diaries', mode)
    try {
      const result = await run(tx)
      await tx.done
      return result
    } catch (error) {
      try { tx.abort() } catch { /* Ya terminó la transacción. */ }
      await tx.done.catch(() => undefined)
      throw error
    }
  } catch (cause) {
    if (cause instanceof DiaryError) throw cause
    throw new Error('No se pudo acceder al almacenamiento local del diario de comidas.', { cause })
  } finally {
    db?.close()
  }
}

// La comprobación de revisión y la escritura comparten transacción entre pestañas.
function update(profileId: string, change: (current: FoodDiary) => FoodDiary) {
  return transact('readwrite', async tx => {
    const current = load(profileId, await tx.store.get(profileId))
    const next = change(current)
    if (next !== current) {
      checkRevision(next.revision)
      await tx.store.put(next, profileId)
    }
    return next
  })
}

export const diaryStore = {
  async read(profileId: string): Promise<FoodDiary> {
    checkProfile(profileId)
    return load(profileId, await transact('readonly', tx => tx.store.get(profileId)))
  },

  async reconcile(local: FoodDiary, remote: FoodDiary): Promise<FoodDiary> {
    const profileId = local?.profileId
    checkProfile(profileId)
    const expected = copyDiary(profileId, local)
    const { entries } = copyDiary(profileId, remote)
    return update(profileId, current => {
      const previous = JSON.stringify(current.entries)
      if (current.revision !== expected.revision || previous !== JSON.stringify(expected.entries)) {
        throw new DiaryError('El diario cambió. Vuelve a cargarlo antes de sincronizar.')
      }
      if (previous === JSON.stringify(entries)) return current
      // Un lote importado puede tener más comidas que revisiones locales.
      return { profileId, revision: Math.max(current.revision + 1, entries.length), entries }
    })
  },

  async readAccountCopy(profileId: string) {
    checkProfile(profileId)
    const saved = await transact('readonly', tx => tx.store.get(profileId))
    return { generation: cacheGeneration(saved), diary: load(profileId, saved) }
  },

  async saveAccountCopy(remote: FoodDiary, generation: number): Promise<FoodDiary> {
    const profileId = remote?.profileId
    checkProfile(profileId)
    checkRevision(generation)
    const server = copyDiary(profileId, remote)
    return transact('readwrite', async tx => {
      const saved = await tx.store.get(profileId)
      const conflict = () => new DiaryError('El diario cambió. Vuelve a cargarlo antes de sincronizar.')
      if (cacheGeneration(saved) !== generation) throw conflict()
      if (saved && typeof saved === 'object' && 'server' in saved) {
        const current = copyDiary(profileId, saved.server)
        if (current.revision > server.revision) return current
        if (current.revision === server.revision) {
          if (JSON.stringify(current.entries) !== JSON.stringify(server.entries)) throw conflict()
          return current
        }
      }
      // Las copias anteriores solo tenían una revisión local y se actualizan al consultar el servidor.
      await tx.store.put({ generation, server }, profileId)
      return server
    })
  },

  async confirm(profile: FoodProfile, review: MealReview, confirmed: boolean): Promise<FoodDiary> {
    checkProfile(profile?.id)
    if (typeof confirmed !== 'boolean') throw new DiaryError('Confirma expresamente la comida.')
    const pending = copyReview(profile.id, review)
    const person = structuredClone(profile)
    return update(person.id, current => {
      if (confirmed && pending.revision > current.revision) throw new DiaryError('Revisión del diario inválida.')
      try {
        return confirmMeal(current, person, pending, confirmed)
      } catch (cause) {
        throw new DiaryError(cause instanceof Error && cause.name === 'Error'
          ? cause.message : 'Revisa el perfil y la comida antes de confirmar.', { cause })
      }
    })
  },

  async remove(profileId: string, mealId: string, revision: number): Promise<FoodDiary> {
    checkProfile(profileId)
    if (!validId(mealId)) throw new DiaryError('Falta identificar la comida.')
    checkRevision(revision)
    return update(profileId, current => {
      const next = removeMeal(current, profileId, mealId)
      // Repetir un borrado es inocuo salvo que el mismo ID se haya registrado de nuevo.
      if (revision > current.revision || (next !== current && revision !== current.revision)) {
        throw new DiaryError('El registro cambió. Vuelve a revisar la comida antes de eliminarla.')
      }
      return next
    })
  },

  async deleteProfile(profileId: string): Promise<void> {
    checkProfile(profileId)
    await transact('readwrite', async tx => {
      const saved = await tx.store.get(profileId)
      const revision = saved && typeof saved === 'object' && 'server' in saved
        ? cacheGeneration(saved) : typeof saved === 'number' ? saved : saved?.revision ?? 0
      checkRevision(revision)
      checkRevision(revision + 1)
      await tx.store.put(revision + 1, profileId)
    })
  },
}
