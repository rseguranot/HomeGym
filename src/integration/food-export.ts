import type { AccountResult, AccountView } from '../contracts/accounts'
import { diaryStore } from '../food/diary-store'
import type { ConfirmedMeal } from '../food/diary'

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

/** Descarga del laboratorio. El diario de este dispositivo nunca se envía al servidor. */
export async function withLocalMeals(session: AccountView, result: AccountResult) {
  const { view } = result
  const data = structuredClone(result.exported)
  if (!record(data) || !record(data.snapshot) || !record(data.snapshot.profile)) mismatch()
  const { id, email } = data.snapshot.profile
  if (
    typeof id !== 'string' || !id.trim() || typeof email !== 'string' || !email.trim() ||
    session.status === 'invitedOnly' || session.status !== view.status || data.status !== view.status ||
    session.email !== email || view.email !== email || Object.hasOwn(data, 'localMeals')
  ) mismatch()

  for (const owner of [session, view]) {
    const profile = owner.snapshot?.profile
    if (!profile && owner.status !== 'active') continue
    if (profile?.id !== id || profile.email !== email) mismatch()
  }
  // Sin membresía activa el servidor permite la descarga pero la sesión no expone
  // el ID del titular. Nunca elegir un diario solo por correo o por el ID del archivo.
  if (session.status !== 'active') return data
  const diary = await diaryStore.read(id)
  if (diary.profileId !== id || diary.entries.some(meal => meal.profileId !== id)) mismatch()
  return diary.entries.length ? { ...data, localMeals: diary.entries.map(exportMeal) } : data
}
