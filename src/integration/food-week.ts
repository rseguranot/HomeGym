import { weekdays, type ISODate } from '../contracts'
import { profileMenu, type ConfirmedMeal } from '../food'
import { menuDates, weekday } from '../food/calendar'
import { key, slots, validQuantity } from '../food/catalog'
import type { ReadyFood } from './food'

export interface FoodWeek {
  readonly monday: ISODate
  readonly sunday: ISODate
  readonly through: ISODate | null
  readonly elapsedDays: number
  readonly recordedDays: number
  readonly recordedMeals: number
  readonly recordedSlots: number
  readonly comparedSlots: number
  readonly differentSlots: number
  /** Solo lo confirmado. Un diario sin datos no equivale a cero calorías. */
  readonly estimatedKcal: number | null
  readonly feedback: string
}

// La cuenta solo necesita el menú validado y el diario de su titular.
type WeekInput = Pick<ReadyFood, 'status' | 'plan' | 'diary'> & {
  inventory: { stock: { householdId: string } }
}

function checkScope(food: WeekInput) {
  const { plan, diary } = food
  const { agenda, profile, menu } = plan
  if (food.status !== 'ready' || plan.status !== 'ready' || agenda.status !== 'ready' ||
      !profile.id.trim() || !profile.householdId.trim() || profile.id !== agenda.profileId ||
      diary.profileId !== profile.id || profile.householdId !== agenda.householdId ||
      food.inventory.stock.householdId !== profile.householdId) {
    throw new Error('Revisa el perfil y el hogar del diario de comidas.')
  }
  for (const current of [menu, agenda.menu]) {
    if (current.householdId !== profile.householdId || current.profileIds.length !== 1 ||
        current.profileIds[0] !== profile.id || current.days.some(day => day.dishes.some(dish =>
          dish.servings.length !== 1 || dish.servings[0].profileId !== profile.id))) {
      throw new Error('El menú no corresponde al perfil y al hogar activos.')
    }
  }
  const period = menuDates(plan.period)
  const accepted = menuDates({ start: agenda.monday, days: 7 })
  if (weekday(agenda.monday) !== 0 ||
      ('month' in plan.period ? !accepted.some(date => period.includes(date)) : plan.period.start !== agenda.monday) ||
      menu.days.length !== period.length || menu.days.some((day, index) => day.date !== period[index] ||
        day.dishes.length !== slots.length || day.dishes.some((dish, i) => dish.slot !== slots[i]))) {
    throw new Error('El período del menú no coincide con la agenda.')
  }
  if (diary.entries.some(entry => entry.profileId !== profile.id)) {
    throw new Error('El diario contiene comidas de otro perfil.')
  }
}

type Difference = { day: string; slot: string; kind: 'dish' | 'portion' }

function comment(elapsedDays: number, days: string[], meals: number, recordedSlots: number, example?: Difference) {
  if (!elapsedDays) return 'Esta semana aún no ha empezado.'
  if (!meals) return 'Aún no hay comidas confirmadas para estos días. Si quieres, puedes empezar por anotar una comida que recuerdes.'
  const when = days.length <= 2 ? 'el ' + days.join(' y el ') : 'en ' + days.length + ' días'
  const opening = 'Registraste ' + (meals === 1 ? 'una comida' : meals + ' comidas') + ' ' + when + '.'
  const coverage = recordedSlots === 7 * slots.length
    ? 'Hay registros en los cinco turnos de cada día.'
    : 'El resumen solo incluye lo que confirmaste.'
  if (example) {
    const article = ['Desayuno', 'Almuerzo'].includes(example.slot) ? 'el' : 'la'
    const what = example.kind === 'dish' ? 'un plato distinto del previsto' : 'una porción distinta de la prevista'
    return [opening, coverage,
      'Para ' + article + ' ' + example.slot.toLowerCase() + ' del ' + example.day +
      ' anotaste ' + what + ' en el menú actual.',
      example.kind === 'dish'
        ? 'Si te gustó ese plato, puedes elegirlo para tu próximo menú.'
        : 'Si esa porción te resultó práctica, puedes actualizar la cantidad en tu próximo menú.',
    ].join(' ')
  }
  const suggestion = days.length === 1
    ? 'Si te sirve, puedes anotar la próxima comida después de comer.'
    : 'Puedes elegir un plato que te haya resultado práctico para repetirlo en tu próximo menú.'
  return [opening, coverage, suggestion].join(' ')
}

/** Resumen privado para texto y voz. Las fechas civiles son inclusivas y las aporta el controlador.
 * ReadyFood no informa de la edad. El comentario se limita al registro, sin metas para ningún perfil. */
export function weeklyFood(food: WeekInput, cutoff: ISODate, monday: ISODate = food.plan.agenda.monday): FoodWeek {
  checkScope(food)
  weekday(cutoff)
  if (weekday(monday) !== 0) throw new Error('La semana debe comenzar un lunes.')
  const dates = menuDates({ start: monday, days: 7 })
  const sunday = dates[6]
  const elapsed = dates.filter(date => date <= cutoff)
  const planned = profileMenu(food.plan.menu, food.diary.profileId)
  if (!planned.some(day => dates.includes(day.date))) throw new Error('La semana no coincide con el período del menú.')

  const ids = new Set<string>()
  const bySlot = new Map<string, ConfirmedMeal[]>()
  for (const entry of food.diary.entries) {
    if (!elapsed.includes(entry.date)) continue
    if (!entry.id.trim() || ids.has(entry.id) || !entry.title.trim() || !slots.includes(entry.slot) ||
        entry.ingredientsVerified !== true || entry.portionUncertain || !validQuantity(entry.portions) ||
        !Number.isFinite(entry.estimatedKcal) || entry.estimatedKcal < 0) {
      throw new Error('Revisa las comidas confirmadas de la semana.')
    }
    ids.add(entry.id)
    const slot = entry.date + '/' + entry.slot
    const group = bySlot.get(slot) ?? []
    group.push(entry)
    bySlot.set(slot, group)
  }

  let estimate = 0
  let comparedSlots = 0
  let differentSlots = 0
  let example: Difference | undefined
  const days: string[] = []
  for (const [index, date] of elapsed.entries()) {
    const day = weekdays[index].toLowerCase()
    const menu = planned.find(item => item.date === date)
    for (const slot of slots) {
      const entries = bySlot.get(date + '/' + slot)
      if (!entries) continue
      if (days.at(-1) !== day) days.push(day)
      for (const entry of entries) estimate += entry.estimatedKcal

      // El diario sigue siendo personal al cambiar de mes. Sin turno visible o con varias
      // ingestas en un turno no se puede afirmar qué plato sustituyó al previsto.
      const proposal = menu?.meals.find(item => item.slot === slot)
      if (!proposal || entries.length !== 1) continue
      comparedSlots++
      const [meal] = entries
      const sameDish = key(meal.title) === key(proposal.title)
      if (sameDish && meal.portions === proposal.portions) continue
      differentSlots++
      example ??= { day, slot, kind: sameDish ? 'portion' : 'dish' }
    }
  }
  const estimatedKcal = ids.size ? Number(estimate.toPrecision(12)) : null
  if (estimatedKcal !== null && !Number.isFinite(estimatedKcal)) {
    throw new Error('El total estimado de la semana está fuera de rango.')
  }
  return {
    monday, sunday, through: elapsed.at(-1) ?? null, elapsedDays: elapsed.length,
    recordedDays: days.length, recordedMeals: ids.size, recordedSlots: bySlot.size,
    comparedSlots, differentSlots, estimatedKcal,
    feedback: comment(elapsed.length, days, ids.size, bySlot.size, example),
  }
}

/** El conteo incluye todos los turnos registrados. Solo comentar días transcurridos del plan activo. */
export function foodComment(plan: { profileId: string; monday: ISODate }, food: WeekInput | undefined, today: ISODate) {
  if (!food || food.plan.agenda.profileId !== plan.profileId || food.plan.agenda.monday !== plan.monday) return ''
  try {
    const review = weeklyFood(food, today, plan.monday)
    return review.recordedMeals ? review.feedback : ''
  } catch {
    // No exponer datos parciales si no se pudo verificar la semana y su titular.
    return ''
  }
}
