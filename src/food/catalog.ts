import type { Answers, ISODate, Meal } from '../contracts'
import { dailyMeals, mealAlternatives } from '../domain/menu'
import { saveAnswers } from '../domain/questionnaire'
import { sundayOf } from './calendar'
import { previousRecipes } from './legacy'

export interface Exclusion {
  readonly kind: 'dish' | 'ingredient'
  readonly name: string
  readonly from: ISODate
  readonly duration: 'week' | 'permanent'
}

export interface FoodProfile {
  readonly id: string
  readonly householdId: string
  readonly diet: Answers['diet']
  readonly allergies: readonly string[]
  readonly intolerances?: readonly string[]
  readonly professionalAvoid?: readonly string[]
  readonly exclusions?: readonly Exclusion[]
  readonly portions: number
}

export type Recipe = Readonly<Pick<Meal, 'slot' | 'title'>> & { readonly ingredients: readonly string[] }

function catalog(diet: string, allergies: string[]) {
  const preferences = { diet, allergies }
  return dailyMeals(preferences, 'catalog', 0).map(first =>
    [first, ...mealAlternatives(preferences, first)])
}

const current = catalog('Variada', ['Ninguna'])
export const slots: readonly string[] = current.map(group => group[0].slot)
const all = current.map((group, i) => [
  ...group, ...previousRecipes[i].map(recipe => ({ ...recipe, slot: slots[i] })),
])
const titles = new Set(all.flat().map(recipe => key(recipe.title)))
const ingredients = new Set(all.flat().flatMap(recipe => recipe.ingredients))

export function matchesRecipe(slot: number, meal: Recipe) {
  return all[slot].some(recipe => recipe.slot === meal.slot && recipe.title === meal.title &&
    recipe.ingredients.length === meal.ingredients.length &&
    recipe.ingredients.every((name, index) => name === meal.ingredients[index]))
}

export function key(value: string) {
  return value.trim().toLowerCase().normalize('NFC')
}

export function validQuantity(value: number) {
  return Number.isFinite(value) && value > 0
}

// Los perfiles anteriores pueden tener otras palabras para el mismo ingrediente.
const groups = new Map<string, readonly string[]>([
  ['leche', ['leche', 'yogur de leche']],
  ['gluten', ['pan de trigo', 'pasta de trigo', 'avena']],
  ['trigo', ['pan de trigo', 'pasta de trigo']],
  ['garbanzos', ['garbanzos', 'harina de garbanzo', 'puré de garbanzo']],
  ['maíz', ['maíz', 'harina de maíz', 'tortilla de maíz', 'choclo']],
  ['arroz', ['arroz', 'bebida de arroz']],
  ['yuca', ['yuca', 'casabe']],
  ['pescado', ['pescado', 'trucha']],
])
for (const aliases of [
  ['aguacate', 'palta'], ['habichuelas', 'frijoles'], ['auyama', 'zapallo'],
  ['batata', 'camote'], ['lechosa', 'papaya'], ['guineo maduro', 'banana'],
]) {
  for (const name of aliases) groups.set(name, aliases)
}

function expand(name: string) {
  const id = key(name)
  if (groups.has(id)) return groups.get(id)!
  if (!ingredients.has(id)) throw new Error('Revisa el ingrediente fuera del catálogo.')
  return [id]
}

export function profileRules(profile: FoodProfile) {
  if (!validQuantity(profile.portions)) throw new Error('Revisa la cantidad de porciones.')
  return { portions: profile.portions, ...dietaryRules(profile) }
}

// El estado se refiere al día seleccionado en el calendario, incluso al revisar otro mes.
export function exclusionsOn(rules: readonly Exclusion[], date: ISODate) {
  const groups: Record<'active' | 'scheduled' | 'expired', Exclusion[]> = {
    active: [], scheduled: [], expired: [],
  }
  for (const rule of rules) {
    if (date < rule.from) groups.scheduled.push(rule)
    else if (rule.duration === 'week' && date > sundayOf(rule.from)) groups.expired.push(rule)
    else groups.active.push(rule)
  }
  return groups
}

// Incluir alternativas del catálogo aunque no aparezcan en los cinco turnos visibles.
export function exclusionOptions(profile: FoodProfile, date: ISODate) {
  const rules = profileRules(profile)
  const recipes = slots.flatMap((_, i) => rules.options(i, date, 0))
  const sorted = (names: string[]) => [...new Set(names)].sort((a, b) => a.localeCompare(b, 'es-DO'))
  return {
    dish: sorted(recipes.map(recipe => recipe.title)),
    ingredient: sorted(recipes.flatMap(recipe => recipe.ingredients)),
  }
}

// El plan aceptado de E1 permite comprobar restricciones antes de conocer la porción.
export function dietaryRules(profile: Omit<FoodProfile, 'portions'>) {
  const { id, householdId, diet } = profile
  const allergies = [...profile.allergies]
  if (!id.trim() || !householdId.trim() || !diet) throw new Error('Revisa el perfil, el hogar y la dieta.')
  saveAnswers({}, { diet, allergies }, 0)
  const avoid = new Set([
    ...allergies.filter(name => name !== 'Ninguna'),
    ...(diet === 'Vegana' ? ['huevo', 'leche'] : []),
    ...(diet !== 'Variada' ? ['pollo', 'pescado'] : []),
    ...(profile.intolerances ?? []),
    ...(profile.professionalAvoid ?? []),
  ].flatMap(expand))
  const exclusions = (profile.exclusions ?? []).map(rule => {
    const sunday = sundayOf(rule.from)
    if ((rule.duration !== 'week' && rule.duration !== 'permanent') ||
        (rule.kind !== 'dish' && rule.kind !== 'ingredient') ||
        (rule.kind === 'dish' && !titles.has(key(rule.name)))) {
      throw new Error('Revisa la exclusión del menú.')
    }
    const blocked = rule.kind === 'ingredient' ? expand(rule.name) : []
    return { ...rule, sunday, blocked }
  })
  const options = catalog(diet, allergies)
  function allowed(recipe: Recipe, date: ISODate) {
    return !recipe.ingredients.some(name => avoid.has(name)) &&
      !exclusions.some(rule => date >= rule.from &&
        (rule.duration === 'permanent' || date <= rule.sunday) &&
        (rule.kind === 'dish' ? key(recipe.title) === key(rule.name)
          : recipe.ingredients.some(name => rule.blocked.includes(name))))
  }
  return {
    allowed,
    known: (name: string) => ingredients.has(key(name)),
    restricted: (name: string) => avoid.has(key(name)),
    options(slot: number, date: ISODate, index: number): Recipe[] {
      const recipes = options[slot]
      const start = index % recipes.length
      return [...recipes.slice(start), ...recipes.slice(0, start)].filter(recipe => allowed(recipe, date))
    },
  }
}
