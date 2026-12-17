import type { ISODate } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import { menuDates, weekday } from './calendar'
import { dietaryRules, matchesRecipe, slots, validQuantity, type FoodProfile, type Recipe } from './catalog'
import type { KitchenDish, Menu } from './menu'

export type AgendaProfile = Pick<FoodProfile, 'id' | 'householdId'> & Partial<FoodProfile> & {
  readonly portionsByMeal?: Readonly<Record<string, number>>
}

export type AgendaIssue = 'missing-portions' | 'invalid-portions' | 'unmatched-recipe' | 'restricted'

export interface AgendaMeal extends Recipe {
  readonly id: string
  readonly portions?: number
  readonly issues: readonly AgendaIssue[]
}

export type FoodAgenda = {
  readonly profileId: string
  readonly householdId: string
  readonly monday: ISODate
  readonly revision: number
  readonly days: readonly { readonly date: ISODate; readonly meals: readonly AgendaMeal[] }[]
} & (
  | { readonly status: 'review'; readonly menu?: never }
  | { readonly status: 'ready'; readonly menu: Menu }
)

// Importa únicamente la versión aceptada. No regenerar la semana con planMenu,
// ya que se perderían las sustituciones hechas antes de aceptar.
export function acceptedFoodAgenda(view: AccountView, profile?: AgendaProfile): FoodAgenda {
  const { snapshot, family } = view
  if (view.status !== 'active' || !snapshot || !family) throw new Error('Se necesita una cuenta activa.')
  const plan = snapshot.active
  if (!plan) throw new Error('Falta aceptar el plan semanal.')
  const profileId = snapshot.profile.id
  const members = family.members.filter(member => member.id === profileId)
  const householdId = members[0]?.householdId
  if (plan.profileId !== profileId || members.length !== 1 || !family.households.some(h => h.id === householdId) ||
      (profile && (profile.id !== profileId || profile.householdId !== householdId))) {
    throw new Error('Revisa el perfil y el hogar del plan aceptado.')
  }
  const { diet, allergies } = snapshot.answers
  if (!diet || !allergies) throw new Error('Falta revisar la dieta y las alergias del plan.')
  const rules = [dietaryRules({ id: profileId, householdId, diet, allergies })]
  if (profile) {
    // Las restricciones actuales se suman a las aceptadas, incluso si cambió la dieta.
    rules.push(dietaryRules({ ...profile, diet: profile.diet ?? diet, allergies: profile.allergies ?? allergies }))
  }

  const { monday, revision } = plan
  const dates = menuDates({ start: monday, days: 7 })
  if (weekday(monday) !== 0 || plan.days.length !== dates.length) throw new Error('Semana aceptada inválida.')
  const ids = new Set<string>()
  const kitchen: Menu['days'][number][] = []
  const days = dates.map((date, dayIndex) => {
    const day = plan.days[dayIndex]
    if (day?.date !== date || day.meals.length !== slots.length) throw new Error('Día del plan incompleto.')
    const dishes: KitchenDish[] = []
    const meals = slots.map((slot, position): AgendaMeal => {
      const meal = day.meals[position]
      if (meal?.slot !== slot || !meal.id.trim() || ids.has(meal.id)) throw new Error('Turno o comida inválida.')
      const { id, title } = meal
      ids.add(id)
      const ingredients = [...(meal.ingredients ?? [])]
      const recipe = { slot, title, ingredients }
      const issues: AgendaIssue[] = []
      const exact = matchesRecipe(position, recipe)
      if (!exact) issues.push('unmatched-recipe')
      if (rules.some(rule => ingredients.some(rule.restricted) ||
          (exact && !rule.options(position, date, 0).some(option => option.title === title)))) {
        issues.push('restricted')
      }
      const byMeal = profile?.portionsByMeal
      const portions = byMeal && Object.hasOwn(byMeal, id) ? byMeal[id] : profile?.portions
      if (portions === undefined || !validQuantity(portions)) {
        issues.push(portions === undefined ? 'missing-portions' : 'invalid-portions')
        return { id, ...recipe, issues }
      }
      if (!issues.length) {
        dishes.push({ ...recipe, ingredients: [...ingredients], cooking: 'individual',
          servings: [{ profileId, mealId: id, portions }] })
      }
      return { id, ...recipe, portions, issues }
    })
    kitchen.push({ date, dishes })
    return { date, meals }
  })
  const agenda = { profileId, householdId, monday, revision, days }
  if (days.some(day => day.meals.some(meal => meal.issues.length))) return { ...agenda, status: 'review' }
  return { ...agenda, status: 'ready', menu: { householdId, profileIds: [profileId], days: kitchen } }
}
