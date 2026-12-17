import type { KitchenShare, KitchenTurn } from '../contracts/kitchen'
import { menuDates, weekday } from '../food/calendar'
import { profileRules, slots, validQuantity } from '../food/catalog'
import type { ReadyFood } from './food'

export interface KitchenChoices {
  readonly profileIds: readonly string[]
  readonly shared: readonly KitchenTurn[]
  readonly absences: readonly KitchenTurn[]
}

// Límites del contrato de cocina. No redondear las porciones que se autorizaron.
function validId(id: string) {
  return typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(id)
}

// Las importaciones admiten IDs opacos. Si es un ID de E1, verificar además su titular y turno.
function validMeal(id: string, holder: string, date: string, slot: number) {
  return validId(id) && (!/^.+-\d{4}-\d{2}-\d{2}-m\d+$/.test(id) ||
    id === holder + '-' + date + '-m' + slot)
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
      throw new Error('Elige turnos de la semana aceptada.')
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
      menu.householdId !== agenda.householdId || menu.profileIds.length !== 1 ||
      menu.profileIds[0] !== profile.id || !validPortions(profile.portions)) {
    throw new Error('Revisa la cuenta, el hogar y las porciones antes de compartir.')
  }
  const { monday, revision, householdId } = agenda
  const profileIds = participants(choices.profileIds, profile.id)
  const dates = menuDates({ start: monday, days: 7 })
  // acceptedWeek también comprueba que la sesión y el hogar sigan vigentes.
  const week = food.acceptedWeek()
  if (monday.startsWith('0000-') || weekday(monday) !== 0 || !Number.isSafeInteger(revision) || revision < 0 ||
      week.length !== dates.length || agenda.days.length !== dates.length) {
    throw new Error('Revisa la semana y la revisión del plan aceptado.')
  }
  const rules = profileRules({ ...profile, exclusions })
  const seen = new Set<string>()
  const meals = dates.flatMap((date, day) => {
    const current = week[day]
    const accepted = agenda.days[day]
    if (current?.date !== date || accepted?.date !== date ||
        current.meals.length !== slots.length || accepted.meals.length !== slots.length) {
      throw new Error('Faltan comidas de la semana aceptada.')
    }
    return slots.map((slot, i) => {
      const meal = current.meals[i]
      const original = accepted.meals[i]
      if (meal?.slot !== slot || original?.slot !== slot || !validMeal(meal.id, profile.id, date, i) ||
          meal.id !== original.id || seen.has(meal.id) || !validPortions(meal.portions) ||
          !rules.options(i, date, day).some(option => option.title === meal.title)) {
        throw new Error('Revisa los platos y las porciones de la semana aceptada.')
      }
      seen.add(meal.id)
      return { id: meal.id, title: meal.title, portions: meal.portions }
    })
  })
  const relevant = exclusions.filter(rule =>
    rule.from <= dates[6] && (rule.duration === 'permanent' || rule.from >= monday))
  const { intolerances = [], professionalAvoid = [] } = profile
  if (relevant.length > 100 || intolerances.length > 64 || professionalAvoid.length > 64) {
    throw new Error('Revisa la cantidad de restricciones antes de compartir.')
  }
  return {
    householdId, monday, planRevision: revision, profileIds, portions: profile.portions, meals,
    shared: turns(choices.shared, dates),
    absences: turns(choices.absences, dates),
    exclusions: relevant.map(({ kind, name, from, duration }) => ({ kind, name: label(name), from, duration })),
    intolerances: intolerances.map(label),
    professionalAvoid: professionalAvoid.map(label),
  }
}
