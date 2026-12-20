import type { Snapshot } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import {
  acceptedFoodAgenda,
  changePortions,
  planMenu,
  replaceDish,
  shoppingList,
  type Exclusion,
  type FoodProfile,
  type FoodAgenda,
  type KitchenDish,
  type Menu,
  type MenuPeriod,
} from '../food'
import { demoFoodAgenda } from '../food/snapshot'
import { menuDates } from '../food/calendar'
import { dietaryRules, key, validQuantity } from '../food/catalog'

export type FoodSource = (
  | { mode: 'demo'; snapshot: Snapshot }
  | { mode: 'account'; view: AccountView }
) & { restrictions?: Pick<FoodProfile, 'intolerances' | 'professionalAvoid'> }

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

/** Al renovar el calendario se vuelven a confirmar las porciones generales.
 * Las elecciones de turnos futuros siguen perteneciendo a sus fechas. */
export function carryMenu(agenda: FoodAgenda, previous?: MenuSettings): MenuSettings {
  const settings = initialMenu(agenda)
  if (!previous) return settings
  const prefix = agenda.profileId + '-'
  for (const [mealId, choice] of Object.entries(previous.changes)) {
    if (!mealId.startsWith(prefix)) continue
    const turn = /^([0-9]{4}-[0-9]{2}-[0-9]{2})-m[0-4]$/.exec(mealId.slice(prefix.length))
    if (turn && turn[1] >= agenda.monday) settings.changes[mealId] = choice
  }
  return settings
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

// Las reglas adicionales se aplican incluso cuando todavía no hay porciones.
// El plan aceptado conserva sus identificadores y solo cambian platos incompatibles.
function compatibleAgenda(agenda: FoodAgenda, preferences: Omit<FoodProfile, 'portions'>,
  changes: MenuSettings['changes']): FoodAgenda {
  if (
    !preferences.intolerances?.length &&
    !preferences.professionalAvoid?.length &&
    !preferences.exclusions?.length && !Object.keys(changes).length
  ) return agenda
  const rules = dietaryRules(preferences)
  const days = agenda.days.map(({ date, meals }, index) => {
    const chosen = new Set<string>()
    const compatible = meals.map((meal, slot) => {
      const options = rules.options(slot, date, index)
      const recipe = options.find(item => item.title === changes[meal.id]?.title) ??
        options.find(item => item.title === meal.title) ??
        options.find(item => !chosen.has(item.title)) ?? options[0]
      if (!recipe) throw new Error(`Sin opciones compatibles para ${meal.slot} del ${date}.`)
      chosen.add(recipe.title)
      return { ...meal, title: recipe.title, ingredients: [...recipe.ingredients] }
    })
    return { date, meals: compatible }
  })
  if (agenda.status === 'review') return { ...agenda, days }
  const menu = {
    ...agenda.menu,
    days: agenda.menu.days.map((day, i) => ({
      ...day,
      dishes: day.dishes.map((dish, j) => {
        const { title, ingredients } = days[i].meals[j]
        return { ...dish, title, ingredients }
      }),
    })),
  }
  return { ...agenda, days, menu }
}

/** E1 crea un identificador estable por perfil, fecha y turno. Las sustituciones
 * conservan ese identificador y las porciones, aunque cambie la duración del menú. */
export function buildFoodPlan(
  source: FoodSource,
  settings: MenuSettings,
  exclusions: readonly Exclusion[],
): FoodPlan {
  const { period, portions, changes } = settings
  const accepted = activeAgenda(source, portions)
  validatePeriod(period, accepted)
  if (
    accepted.days.some((day) =>
      day.meals.some((meal) => meal.issues.some((issue) => issue !== 'missing-portions')),
    )
  ) {
    throw new Error(
      'Revisa los platos, las restricciones y las porciones del plan antes de continuar.',
    )
  }
  const snapshot = source.mode === 'demo' ? source.snapshot : source.view.snapshot!
  const { diet, allergies } = snapshot.answers
  if (!diet || !allergies) throw new Error('Faltan las preferencias de alimentación.')
  const preferences = {
    id: accepted.profileId,
    householdId: accepted.householdId,
    diet,
    allergies,
    intolerances: snapshot.answers.dislikedFoods?.length
      ? [...new Set([...(source.restrictions?.intolerances ?? []), ...snapshot.answers.dislikedFoods])]
      : source.restrictions?.intolerances,
    professionalAvoid: source.restrictions?.professionalAvoid,
    exclusions,
  }
  const agenda = compatibleAgenda(accepted, preferences, portions === undefined ? changes : {})
  if (agenda.status === 'review' || portions === undefined)
    return { status: 'review', agenda, period, exclusions }
  const profile: FoodProfile = { ...preferences, portions }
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
  // El catálogo incluye medias unidades. Evitar que una cantidad positiva se convierta en cero.
  if (
    (change.type === 'portion' || change.type === 'portions') &&
    (!validQuantity(change.portions) || change.portions / 2 === 0)
  ) throw new Error('Cantidad de porciones fuera de rango.')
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
      const adjusted = change.type === 'replace'
        ? replaceDish(current.menu, [current.profile], mealId, change.title)
        : changePortions(current.menu, mealId, change.portions)
      // El índice de rotación cambia entre mes y quincena. Fijar el plato que se ajustó.
      const { title } = adjusted.days.flatMap(day => day.dishes)
        .find(dish => dish.servings.some(serving => serving.mealId === mealId))!
      const override = change.type === 'replace' ? { title } : { title, portions: change.portions }
      next = {
        ...settings,
        changes: { ...settings.changes, [mealId]: { ...settings.changes[mealId], ...override } },
      }
    }
  }
  const plan = buildFoodPlan(source, next, rules)
  if (plan.status === 'ready') {
    // Comprobar que los totales conservan precisión de unidades antes de guardar.
    // Sin despensa, para que las existencias no oculten un desbordamiento.
    const { general } = shoppingList(plan.menu, { householdId: plan.profile.householdId })
    if (general.some(item => !validQuantity(item.quantity) || !Number.isSafeInteger(Math.trunc(item.quantity)))) {
      throw new Error('Cantidad fuera de rango para calcular las compras.')
    }
  }
  return { settings: next, exclusions: rules, plan }
}
