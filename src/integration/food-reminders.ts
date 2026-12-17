import { profileMenu } from '../food/menu'
import type { ReminderInput } from '../reminders'
import type { ReadyFood } from './food'

/** Usar con planReminders o reconcileReminders después de cada cambio de menú o diario. */
export function foodReminderInput(input: ReminderInput, food: ReadyFood): ReminderInput {
  const { profile, active } = input.snapshot
  // Para cancelar los pendientes basta el perfil, incluso si la semana ya no está disponible.
  if (!input.enabled || !active) return { ...input, snapshot: { profile }, confirmedMeals: [] }

  const { agenda, menu, profile: owner } = food.plan
  const id = profile.id
  if (
    active.profileId !== id || agenda.profileId !== id || owner.id !== id ||
    food.diary.profileId !== id || !menu.profileIds.includes(id)
  ) {
    throw new Error('El plan, el menú y el diario deben pertenecer al mismo perfil.')
  }
  if (agenda.householdId !== owner.householdId || menu.householdId !== owner.householdId) {
    throw new Error('El menú no corresponde al hogar de la agenda.')
  }
  if (agenda.monday !== active.monday || agenda.revision !== active.revision) {
    throw new Error('Vuelve a cargar el menú de la semana aceptada.')
  }

  // El menú puede abarcar 14 días o cubrir solo parte de la semana al cambiar de mes.
  // Conservar todos los entrenamientos y omitir comidas sin un plato revisado para esa fecha.
  const reviewed = new Map(profileMenu(menu, id).map(day => [day.date, day.meals]))
  const days = active.days.map(day => ({
    ...day,
    meals: (reviewed.get(day.date) ?? []).map(({ id, slot, title, ingredients }) => ({
      id, slot, title, ingredients,
    })),
  }))
  const confirmedMeals = food.diary.entries
    .filter(entry => entry.profileId === id && days.some(day =>
      day.date === entry.date && day.meals.some(meal => meal.slot === entry.slot),
    ))
    .map(({ profileId, date, slot }) => ({ profileId, date, slot }))

  return { ...input, snapshot: { profile, active: { ...active, days } }, confirmedMeals }
}
