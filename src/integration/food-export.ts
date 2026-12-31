import type { AccountResult, AccountView } from '../contracts/accounts'
import { diaryStore } from '../food/diary-store'
import { sameMeal, type ConfirmedMeal } from '../food/diary'
import { readPendingMeals } from './account-food'
import { watchAccountRevision } from './account-scope'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mismatch(): never {
  throw new Error('No se pudo verificar el titular del historial.')
}

// Solo datos de la ingesta confirmada. Omitir campos internos, adjuntos y transcripciones.
function exportMeal(meal: ConfirmedMeal) {
  const { id, profileId, date, slot, source, title, portions, estimatedKcal } = meal
  return {
    id, profileId, date, slot, source, title, portions, estimatedKcal,
    ingredients: meal.ingredients.map(({ ingredient, quantity, unit }) => ({ ingredient, quantity, unit })),
  }
}

/** Descarga del laboratorio. Leer la cola sin enviar ni descartar comidas. */
export async function withLocalMeals(session: AccountView, result: AccountResult) {
  const { view } = result
  const data = structuredClone(result.exported)
  if (!record(data) || !record(data.snapshot) || !record(data.snapshot.profile)) mismatch()
  const { id, email } = data.snapshot.profile
  if (
    typeof id !== 'string' || !id.trim() || typeof email !== 'string' || !email.trim() ||
    session.status === 'invitedOnly' || session.status !== view.status || data.status !== view.status ||
    session.email !== email || view.email !== email || Object.hasOwn(data, 'localMeals') || Object.hasOwn(data, 'pendingMeals')
  ) mismatch()

  for (const owner of [session, view]) {
    const profile = owner.snapshot?.profile
    if (!profile && owner.status !== 'active') continue
    if (profile?.id !== id || profile.email !== email) mismatch()
  }
  // Sin membresía activa el servidor permite la descarga pero la sesión no expone
  // el ID del titular. Nunca elegir un diario solo por correo o por el ID del archivo.
  if (session.status !== 'active') return data
  const check = watchAccountRevision(id)
  const [diary, pending] = await Promise.all([diaryStore.read(id), readPendingMeals(id)])
  check()
  if (diary.profileId !== id || diary.entries.some(meal => meal.profileId !== id) ||
      pending.some(row => row.meal.profileId !== id ||
        ((row.mode === 'edit' || row.mode === 'remove') && row.original?.profileId !== id))) mismatch()
  if (diary.entries.length) data.localMeals = diary.entries.map(exportMeal)
  if (pending.length) {
    // Puede haberse perdido el acuse de una comida que ya figura en la descarga.
    const remote = data.diary
    let entries: ConfirmedMeal[] = []
    if (remote !== undefined) {
      if (!record(remote) || remote.profileId !== id || !Array.isArray(remote.entries) ||
          remote.entries.some(entry => !record(entry) || entry.profileId !== id)) mismatch()
      entries = remote.entries
    }
    const missing = pending.filter(row => row.mode === 'remove'
      ? entries.some(meal => meal.id === row.meal.id)
      : !entries.some(meal => sameMeal(meal, row.meal)))
    if (missing.length) data.pendingMeals = missing.map(row => {
      if (row.mode === 'remove') return { mode: 'remove', id: row.meal.id }
      const meal = exportMeal(row.meal)
      return row.mode === 'edit' ? { ...meal, mode: 'edit' } : meal
    })
  }
  return data
}
