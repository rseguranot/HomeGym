import type { ISODate } from '../contracts'
import { menuDates, mondayOf, weekday, type MenuPeriod } from './calendar'
import { matchesRecipe, profileRules, slots, validQuantity, type FoodProfile, type Recipe } from './catalog'

export interface SharedMeals {
  readonly profileIds: readonly string[]
  readonly weekdays: readonly number[] // 0 lunes ... 6 domingo
  readonly slots: readonly string[]
}

export interface DatedMeals extends Omit<SharedMeals, 'weekdays'> {
  readonly dates: readonly ISODate[]
}

export interface MenuRequest {
  readonly period: MenuPeriod
  readonly profiles: readonly FoodProfile[]
  readonly shared?: readonly (SharedMeals | DatedMeals)[]
}

interface Serving {
  readonly profileId: string
  readonly mealId: string
  readonly portions: number
}

export interface KitchenDish extends Recipe {
  readonly servings: readonly Serving[]
  readonly cooking: 'individual' | 'shared' | 'separate'
}

interface MenuDay {
  readonly date: ISODate
  readonly dishes: readonly KitchenDish[]
}

export interface Menu {
  readonly householdId: string
  readonly profileIds: readonly string[]
  readonly days: readonly MenuDay[]
}

function household(profiles: readonly FoodProfile[], householdId: string) {
  if (!profiles.length || profiles.some(profile => profile.householdId !== householdId) ||
      new Set(profiles.map(profile => profile.id)).size !== profiles.length) {
    throw new Error('Elige perfiles distintos de un mismo hogar.')
  }
  return new Map(profiles.map(profile => [profile.id, profileRules(profile)]))
}

function schedule(request: MenuRequest, ids: readonly string[], dates: readonly ISODate[]) {
  const groups = new Map<string, readonly string[]>()
  for (const rule of request.shared ?? []) {
    if (rule.profileIds.length < 2 || rule.profileIds.some(id => !ids.includes(id)) ||
        !rule.slots.length) throw new Error('Revisa los participantes y las comidas.')
    // Expandir las recurrencias para detectar también cruces con fechas puntuales.
    let selected: readonly ISODate[]
    if ('weekdays' in rule) {
      const days = rule.weekdays
      if ('dates' in rule || !days.length || new Set(days).size !== days.length ||
          days.some(day => !Number.isInteger(day) || day < 0 || day > 6)) {
        throw new Error('Revisa los días de la semana.')
      }
      selected = dates.filter(date => days.includes(weekday(date)))
    } else {
      selected = rule.dates
    }
    if (!selected?.length || selected.some(date => !dates.includes(date))) {
      throw new Error('Revisa las fechas del menú compartido.')
    }
    for (const date of selected) {
      for (const slot of rule.slots) {
        const position = slots.indexOf(slot)
        if (position < 0) throw new Error('Comida inválida.')
        for (const id of rule.profileIds) {
          const key = `${date}:${position}:${id}`
          if (groups.has(key)) throw new Error('Una persona no puede compartir la misma comida dos veces.')
          groups.set(key, rule.profileIds)
        }
      }
    }
  }
  return groups
}

function common(choices: Recipe[][]) {
  return choices[0].filter(recipe => choices.every(list => list.some(item => item.title === recipe.title)))
}

function dish(recipe: Recipe, servings: readonly Serving[], cooking: KitchenDish['cooking']): KitchenDish {
  const { slot, title, ingredients } = recipe
  return { slot, title, ingredients: [...ingredients], servings, cooking }
}

// Se puede pasar el menú anterior para retener elecciones compatibles al cambiar preferencias.
export function planMenu(request: MenuRequest, previous?: Menu): Menu {
  const householdId = request.profiles[0]?.householdId
  const profiles = household(request.profiles, householdId)
  if (previous && previous.householdId !== householdId) throw new Error('El menú pertenece a otro hogar.')
  const profileIds = [...profiles.keys()]
  const dates = menuDates(request.period)
  const groups = schedule(request, profileIds, dates)
  const days = dates.map((date, index) => {
    const old = previous?.days.find(day => day.date === date)?.dishes ?? []
    const dishes: KitchenDish[] = []
    for (const [position, slot] of slots.entries()) {
      // En las meriendas, rotar después de filtrar las frutas permitidas para todo el grupo.
      const snack = slot.startsWith('Merienda')
      for (const id of profileIds) {
        const ids = groups.get(`${date}:${position}:${id}`) ?? [id]
        if (id !== ids[0]) continue
        const options = ids.map(member => profiles.get(member)!.options(position, date, snack ? 0 : index))
        const compatible = common(options)
        const plan = (members: readonly string[], choices: Recipe[], cooking: KitchenDish['cooking']) => {
          if (!choices.length) throw new Error(`Sin opciones compatibles para ${slot} del ${date}.`)
          const prior = old.find(item => item.slot === slot && item.servings.length === members.length &&
            item.servings.every(serving => members.includes(serving.profileId)))
          // Solo conservar recetas anteriores con sus ingredientes exactos y autorizados.
          const retained = prior && matchesRecipe(position, prior) &&
            members.every(member => profiles.get(member)!.allowed(prior, date)) ? prior : undefined
          const start = snack ? index % choices.length : 0
          const ordered = start ? [...choices.slice(start), ...choices.slice(0, start)] : choices
          const selected = retained ?? choices.find(recipe => recipe.title === prior?.title) ??
            ordered.find(recipe => !dishes.some(item => item.title === recipe.title &&
              item.servings.some(serving => members.includes(serving.profileId)))) ?? ordered[0]
          const servings = members.map(profileId => {
            const mealId = `${profileId}-${date}-m${position}`
            const before = old.flatMap(item => item.servings).find(serving => serving.mealId === mealId)
            return { profileId, mealId, portions: before?.portions ?? profiles.get(profileId)!.portions }
          })
          dishes.push(dish(selected, servings, cooking))
        }
        if (ids.length > 1 && !compatible.length) {
          ids.forEach((member, i) => plan([member], options[i], 'separate'))
        } else {
          plan(ids, compatible, ids.length > 1 ? 'shared' : 'individual')
        }
      }
    }
    return { date, dishes }
  })
  return { householdId, profileIds, days }
}

export function menuWeek(menu: Menu, date: ISODate): Menu {
  const monday = mondayOf(date)
  return { ...menu, days: menu.days.filter(day => mondayOf(day.date) === monday) }
}

export function profileMenu(menu: Menu, profileId: string) {
  if (!menu.profileIds.includes(profileId)) throw new Error('El perfil no participa en este menú.')
  return menu.days.map(day => ({
    date: day.date,
    meals: day.dishes.flatMap(({ servings, slot, title, ingredients, cooking }) =>
      servings.filter(serving => serving.profileId === profileId).map(({ mealId, portions }) =>
        ({ id: mealId, slot, title, ingredients: [...ingredients], portions, cooking }))),
  }))
}

function locate(menu: Menu, mealId: string) {
  for (const day of menu.days) {
    const current = day.dishes.find(item => item.servings.some(serving => serving.mealId === mealId))
    if (current) return { current, date: day.date }
  }
  throw new Error('La comida no pertenece al menú.')
}

export function dishAlternatives(menu: Menu, profiles: readonly FoodProfile[], mealId: string): Recipe[] {
  const { current, date } = locate(menu, mealId)
  const rules = household(profiles, menu.householdId)
  const options = current.servings.map(({ profileId }) => {
    const profile = rules.get(profileId)
    if (!profile) throw new Error('Falta revisar a un participante de la comida.')
    return profile.options(slots.indexOf(current.slot), date, 0)
  })
  return common(options).filter(recipe => recipe.title !== current.title)
    .map(({ slot, title, ingredients }) => ({ slot, title, ingredients: [...ingredients] }))
}

function updateDish(menu: Menu, current: KitchenDish, next: KitchenDish): Menu {
  return { ...menu, days: menu.days.map(day => day.dishes.includes(current)
    ? { ...day, dishes: day.dishes.map(item => item === current ? next : item) }
    : day) }
}

export function replaceDish(menu: Menu, profiles: readonly FoodProfile[], mealId: string, title: string): Menu {
  const { current } = locate(menu, mealId)
  const option = dishAlternatives(menu, profiles, mealId).find(item => item.title === title)
  if (!option) throw new Error('Elige una alternativa compatible para todos los participantes.')
  return updateDish(menu, current, dish(option, current.servings, current.cooking))
}

export function changePortions(menu: Menu, mealId: string, portions: number): Menu {
  if (!validQuantity(portions)) throw new Error('Revisa la cantidad de porciones.')
  const { current } = locate(menu, mealId)
  const servings = current.servings.map(item => item.mealId === mealId ? { ...item, portions } : item)
  return updateDish(menu, current, { ...current, servings })
}
