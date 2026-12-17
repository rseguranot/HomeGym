import type { KitchenShare, KitchenTurn } from '../contracts/kitchen'
import { menuDates, mondayOf, weekday, type MenuPeriod } from '../food/calendar'
import { profileRules, slots, validQuantity } from '../food/catalog'
import { profileMenu } from '../food/menu'
import type { ReadyFood } from './food'

export interface KitchenChoices {
  /** Sin este campo se comparte únicamente la semana aceptada. */
  readonly period?: MenuPeriod
  readonly profileIds: readonly string[]
  readonly shared: readonly KitchenTurn[]
  readonly absences: readonly KitchenTurn[]
}

// Límites del contrato de cocina. No redondear las porciones que se autorizaron.
function validId(id: string) {
  return typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(id)
}

// Solo los turnos importados de la agenda aceptada pueden tener un ID opaco.
function validMeal(id: string, expected: string, authorized: string) {
  return validId(id) && id === authorized && (id === expected || !/^.+-\d{4}-\d{2}-\d{2}-m\d+$/.test(id))
}

function selectedPeriod(requested: MenuPeriod | undefined, visible: MenuPeriod, monday: string): MenuPeriod | undefined {
  if (requested === undefined) return
  if (requested && typeof requested === 'object') {
    if ('month' in requested && 'month' in visible && Object.keys(requested).length === 1 &&
        requested.month === visible.month) {
      return { month: requested.month }
    }
    if (!('month' in requested) && !('month' in visible) && Object.keys(requested).length === 2 &&
        requested.start === monday && visible.start === monday && requested.days === visible.days) {
      return { start: monday, days: requested.days }
    }
  }
  throw new Error('El período elegido debe coincidir con el menú visible.')
}

function validPortions(value: number) {
  return validQuantity(value) && value <= 100 && Number(value.toFixed(3)) === value
}

function participants(ids: readonly string[], holder: string) {
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 5 || !ids.includes(holder) ||
      new Set(ids).size !== ids.length || !Array.from(ids).every(validId)) {
    throw new Error('Elige un grupo de perfiles distintos que incluya al titular.')
  }
  return [...ids]
}

function label(value: string) {
  return value.trim().normalize('NFC')
}

function turns(selection: readonly KitchenTurn[], dates: readonly string[]): KitchenTurn[] {
  if (!Array.isArray(selection)) throw new Error('Falta revisar los turnos de cocina.')
  const seen = new Set<string>()
  return Array.from(selection, turn => {
    if (!turn || !dates.includes(turn.date) || !slots.includes(turn.slot)) {
      throw new Error('Elige turnos del período autorizado.')
    }
    const { date, slot } = turn
    const key = date + ':' + slot
    if (seen.has(key)) throw new Error('Hay un turno de cocina repetido.')
    seen.add(key)
    return { date, slot }
  })
}

/** Prepara solo la propuesta del titular. El envío requiere una acción explícita
 * de su cuenta. El servidor comprueba la pertenencia y el consentimiento de cada integrante. */
export function kitchenShare(food: ReadyFood, choices: KitchenChoices): KitchenShare {
  const { agenda, profile, menu, exclusions } = food.plan
  if (food.status !== 'ready' || food.plan.status !== 'ready' || agenda.status !== 'ready' ||
      !validId(profile.id) || profile.id !== agenda.profileId || !validId(profile.householdId) ||
      profile.householdId.startsWith('demo:') || profile.householdId !== agenda.householdId ||
      [menu, agenda.menu].some(item => item.householdId !== agenda.householdId ||
        item.profileIds.length !== 1 || item.profileIds[0] !== profile.id) ||
      !validPortions(profile.portions)) {
    throw new Error('Revisa la cuenta, el hogar y las porciones antes de compartir.')
  }
  const { monday, revision, householdId } = agenda
  const profileIds = participants(choices.profileIds, profile.id)
  const period = selectedPeriod(choices.period, food.plan.period, monday)
  const acceptedDates = menuDates({ start: monday, days: 7 })
  // acceptedWeek también comprueba que la sesión y el hogar sigan vigentes.
  const week = food.acceptedWeek()
  if (monday.startsWith('0000-') || weekday(monday) !== 0 || !Number.isSafeInteger(revision) || revision < 0 ||
      week.length !== acceptedDates.length || agenda.days.length !== acceptedDates.length ||
      acceptedDates.some((date, i) => agenda.days[i]?.date !== date || week[i]?.date !== date ||
        agenda.days[i].meals.length !== slots.length || week[i].meals.length !== slots.length)) {
    throw new Error('Revisa la semana y la revisión del plan aceptado.')
  }
  // Sin elección explícita se conserva la semana, incluso si la pantalla muestra un mes.
  const dates = period ? menuDates(period) : acceptedDates
  if (period && (!acceptedDates.some(date => dates.includes(date)) || menu.days.length !== dates.length ||
      menu.days.some(day => day.dishes.length !== slots.length || day.dishes.some(dish =>
        dish.servings.length !== 1 || dish.servings[0].profileId !== profile.id)))) {
    throw new Error('El período o el perfil no coincide con el menú visible.')
  }
  const selected = period ? profileMenu(menu, profile.id) : week
  const rules = profileRules({ ...profile, exclusions })
  const seen = new Set<string>()
  const meals = dates.flatMap((date, day) => {
    const current = selected[day]
    const index = acceptedDates.indexOf(date)
    if (current?.date !== date || current.meals.length !== slots.length) {
      throw new Error('Faltan comidas del período autorizado.')
    }
    return slots.map((slot, i) => {
      const meal = current.meals[i]
      const expected = profile.id + '-' + date + '-m' + i
      const authorized = index < 0 ? expected : agenda.days[index].meals[i]?.id
      if (meal?.slot !== slot || !validMeal(meal.id, expected, authorized) ||
          (index >= 0 && (agenda.days[index].meals[i]?.slot !== slot ||
            week[index].meals[i]?.slot !== slot || week[index].meals[i].id !== meal.id)) ||
          seen.has(meal.id) || !validPortions(meal.portions) ||
          !rules.options(i, date, day).some(option => option.title === meal.title)) {
        throw new Error('Revisa los platos y las porciones del período autorizado.')
      }
      seen.add(meal.id)
      return { id: meal.id, title: meal.title, portions: meal.portions }
    })
  })
  // Una pausa que empezó antes del día 1 sigue vigente hasta el domingo de esa semana.
  const firstMonday = mondayOf(dates[0])
  const end = dates[dates.length - 1]
  const relevant = exclusions.filter(rule =>
    rule.from <= end && (rule.duration === 'permanent' || rule.from >= firstMonday))
  const { intolerances = [], professionalAvoid = [] } = profile
  if (relevant.length > 100 || intolerances.length > 64 || professionalAvoid.length > 64) {
    throw new Error('Revisa la cantidad de restricciones antes de compartir.')
  }
  return {
    ...(period && { period }),
    householdId, monday, planRevision: revision, profileIds, portions: profile.portions, meals,
    shared: turns(choices.shared, dates),
    absences: turns(choices.absences, dates),
    exclusions: relevant.map(({ kind, name, from, duration }) => ({ kind, name: label(name), from, duration })),
    intolerances: intolerances.map(label),
    professionalAvoid: professionalAvoid.map(label),
  }
}
