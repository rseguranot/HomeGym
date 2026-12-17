import type { Snapshot } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import {
  acceptedFoodAgenda,
  changePortions,
  planMenu,
  replaceDish,
  type Exclusion,
  type FoodProfile,
  type FoodAgenda,
  type KitchenDish,
  type Menu,
  type MenuPeriod,
} from '../food'
import { demoFoodAgenda } from '../food/snapshot'
import { menuDates } from '../food/calendar'
import { key } from '../food/catalog'

export type FoodSource =
  { mode: 'demo'; snapshot: Snapshot } | { mode: 'account'; view: AccountView }

export type FoodChange =
  | { type: 'portions'; portions: number }
  | { type: 'period'; period: MenuPeriod }
  | { type: 'portion'; mealId: string; portions: number }
  | { type: 'replace'; mealId: string; title: string }
  | { type: 'exclude'; rule: Exclusion }
  | { type: 'allow'; rule: Exclusion }

export type MenuSettings = {
  period: MenuPeriod
  portions?: number
  // Se preservan los turnos elegidos aunque el período visible se reduzca.
  changes: Record<string, { title?: string; portions?: number }>
}

export type FoodPlan = {
  agenda: FoodAgenda
  period: MenuPeriod
  exclusions: readonly Exclusion[]
} & (
  | { status: 'review'; profile?: never; menu?: never }
  | { status: 'ready'; profile: FoodProfile; menu: Menu }
)

export function activeAgenda(source: FoodSource, portions?: number) {
  if (source.mode === 'demo') {
    const agenda = demoFoodAgenda(source.snapshot)
    if (portions === undefined) return agenda
    return demoFoodAgenda(source.snapshot, {
      id: agenda.profileId,
      householdId: agenda.householdId,
      portions,
    })
  }
  const { view } = source
  const member = view.family?.members.find((m) => m.id === view.snapshot?.profile.id)
  if (
    !member ||
    !view.snapshot ||
    (view.age !== undefined && view.age !== view.snapshot.answers.age) ||
    view.email !== view.snapshot.profile.email ||
    member.role !== view.role ||
    view.status !== 'active'
  ) {
    throw new Error('Vuelve a entrar con el perfil activo de tu familia.')
  }
  return acceptedFoodAgenda(view, { id: member.id, householdId: member.householdId, portions })
}

const sameRule = (a: Exclusion, b: Exclusion) =>
  a.kind === b.kind && key(a.name) === key(b.name) && a.from === b.from && a.duration === b.duration

export function initialMenu(agenda: FoodAgenda): MenuSettings {
  return { period: { start: agenda.monday, days: 7 }, changes: {} }
}

function validatePeriod(period: MenuPeriod, agenda: FoodAgenda) {
  const dates = menuDates(period)
  if (
    'month' in period
      ? !agenda.days.some((day) => dates.includes(day.date))
      : period.start !== agenda.monday
  ) {
    throw new Error('Elige un período de la semana aceptada.')
  }
}

/** E1 crea un identificador estable por perfil, fecha y turno. Las sustituciones
 * conservan ese identificador y las porciones, aunque cambie la duración del menú. */
export function buildFoodPlan(
  source: FoodSource,
  settings: MenuSettings,
  exclusions: readonly Exclusion[],
): FoodPlan {
  const { period, portions, changes } = settings
  const agenda = activeAgenda(source, portions)
  validatePeriod(period, agenda)
  if (
    agenda.days.some((day) =>
      day.meals.some((meal) => meal.issues.some((issue) => issue !== 'missing-portions')),
    )
  ) {
    throw new Error(
      'Revisa los platos, las restricciones y las porciones del plan antes de continuar.',
    )
  }
  if (agenda.status === 'review' || portions === undefined)
    return { status: 'review', agenda, period, exclusions }
  const snapshot = source.mode === 'demo' ? source.snapshot : source.view.snapshot!
  const { diet, allergies } = snapshot.answers
  if (!diet || !allergies) throw new Error('Faltan las preferencias de alimentación.')
  const profile: FoodProfile = {
    id: agenda.profileId,
    householdId: agenda.householdId,
    diet,
    allergies,
    portions,
    exclusions,
  }
  // Reaplicar únicamente títulos que el catálogo aún permita. La lista de ingredientes
  // se toma del catálogo y nunca de una copia almacenada por el navegador.
  const proposed = planMenu({ period, profiles: [profile] }, agenda.menu)
  const days = proposed.days.map((day) => ({
    date: day.date,
    dishes: day.dishes.map((dish, index): KitchenDish => {
      const serving = dish.servings[0]
      const original = agenda.days.find((d) => d.date === day.date)?.meals[index]
      const mealId = original?.id ?? serving.mealId
      const change = changes[mealId]
      return {
        ...dish,
        title: change?.title ?? dish.title,
        servings: [{ ...serving, mealId, portions: change?.portions ?? portions }],
      }
    }),
  }))
  const merged = planMenu({ period, profiles: [profile] }, { ...proposed, days })
  // Los identificadores de agendas importadas pueden no estar en el formato local.
  const menu: Menu = {
    ...merged,
    days: merged.days.map((day, i) => ({
      ...day,
      dishes: day.dishes.map((dish, j) => ({ ...dish, servings: days[i].dishes[j].servings })),
    })),
  }
  return { status: 'ready', profile, menu, agenda, period, exclusions }
}

export function editFoodPlan(
  source: FoodSource,
  settings: MenuSettings,
  exclusions: readonly Exclusion[],
  change: FoodChange,
) {
  const current = buildFoodPlan(source, settings, exclusions)
  let next = settings
  let rules = exclusions
  if (change.type === 'period') next = { ...settings, period: change.period }
  else if (change.type === 'portions') next = { ...settings, portions: change.portions }
  else {
    if (current.status !== 'ready')
      throw new Error('Confirma las porciones antes de modificar el menú.')
    if (change.type === 'exclude' || change.type === 'allow') {
      const rule = change.rule
      if (change.type === 'exclude' && !current.menu.days.some((day) => day.date === rule.from)) {
        throw new Error('La exclusión debe comenzar en una fecha del menú.')
      }
      rules = exclusions.filter((item) => !sameRule(item, rule))
      if (change.type === 'exclude') rules = [...rules, rule]
    } else {
      const mealId = change.mealId
      if (change.type === 'replace')
        replaceDish(current.menu, [current.profile], mealId, change.title)
      else changePortions(current.menu, mealId, change.portions)
      const override =
        change.type === 'replace' ? { title: change.title } : { portions: change.portions }
      next = {
        ...settings,
        changes: { ...settings.changes, [mealId]: { ...settings.changes[mealId], ...override } },
      }
    }
  }
  return { settings: next, exclusions: rules, plan: buildFoodPlan(source, next, rules) }
}
