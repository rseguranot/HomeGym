import type { ISODate } from '../../src/contracts'
import type { AccountView } from '../../src/contracts/accounts'
import {
  acceptedFoodAgenda, dishAlternatives, planMenu, profileMenu, recipeAmounts, shoppingList,
  type AgendaProfile, type FoodAgenda, type FoodProfile, type KitchenDish, type Menu, type MenuPeriod,
  type DatedMeals, type Stock,
} from '../../src/food'
import { menuDates } from '../../src/food/calendar'
import { matchesRecipe, slots, validQuantity } from '../../src/food/catalog'
import { Denied } from '../port'
import { normalize } from './model'

interface Cook {
  readonly view: AccountView
  readonly profile: AgendaProfile & { readonly portions: number }
  /** Menú individual reconstruido por el servidor para el período autorizado. */
  readonly menu?: Menu
}

interface Turn {
  readonly date: ISODate
  readonly slot: string
}

export interface HouseholdFoodRequest {
  readonly holder: Cook
  readonly period?: MenuPeriod
  /** Orden lexicográfico por ID. De forma predeterminada tiene prioridad el titular. */
  readonly stableOrder?: boolean
  /** Autorización del servidor para sumar la compra del período y cocinar los turnos elegidos. */
  readonly participants: readonly (Cook & { readonly authorized: true })[]
  /** Una entrada por fecha y turno. Si se omiten los IDs, participan todos. */
  readonly shared: readonly (Turn & { readonly profileIds?: readonly string[] })[]
  /** Elimina una porción de la proyección sin alterar el plan individual aceptado. */
  readonly absences?: readonly (Turn & { readonly profileId: string })[]
  readonly stock: Stock
}

function deny(): never {
  throw new Denied('No se pudo verificar la participación en el hogar.')
}

function checkHousehold({ holder, participants, stock }: HouseholdFoodRequest) {
  const people = [holder, ...participants]
  const familyId = holder.view.family?.id
  const householdId = holder.profile.householdId
  const ids = people.map(person => person.profile.id)
  if (!familyId?.trim() || !householdId.trim() || stock.householdId !== householdId ||
      participants.some(p => p.authorized !== true) || new Set(ids).size !== ids.length ||
      new Set(people.map(p => normalize(p.view.email))).size !== people.length) deny()
  // La compra conjunta abarca exactamente el conjunto autorizado.
  const buyers = stock.profileIds
  if (buyers && (buyers.length !== ids.length || !ids.every(id => buyers.includes(id)))) deny()
  for (const { view, profile } of people) {
    const { snapshot, family } = view
    if (view.status !== 'active' || !snapshot || family?.id !== familyId ||
        profile.householdId !== householdId || profile.id !== snapshot.profile.id ||
        snapshot.active?.profileId !== profile.id || !normalize(view.email) ||
        normalize(snapshot.profile.email) !== normalize(view.email) || snapshot.profile.name !== view.name ||
        family.households.filter(h => h.id === householdId).length !== 1) deny()
    // Un traslado o una salida pueden dejar vistas desactualizadas. Comprobar ambos sentidos.
    for (const person of people) {
      const members = family.members.filter(member => member.id === person.profile.id)
      if (members.length !== 1 || members[0].householdId !== householdId ||
          members[0].role !== person.view.role || members[0].name !== person.view.name) deny()
    }
  }
  return people
}

function selections(menu: Menu | undefined, agenda: FoodAgenda, dates: readonly ISODate[]) {
  const invalid = () => new Denied('Revisa el período y las comidas del menú individual.', 409)
  if (!menu) {
    if (dates.length !== 7) throw invalid()
    return agenda.days
  }
  if (menu.householdId !== agenda.householdId || menu.profileIds.length !== 1 ||
      menu.profileIds[0] !== agenda.profileId) deny()
  if (menu.days.length !== dates.length) throw invalid()
  const ids = new Set<string>()
  for (const [index, date] of dates.entries()) {
    const day = menu.days[index]
    if (day.date !== date || day.dishes.length !== slots.length) throw invalid()
    for (const [position, dish] of day.dishes.entries()) {
      const serving = dish.servings[0]
      if (dish.servings.length !== 1 || serving.profileId !== agenda.profileId) deny()
      if (dish.cooking !== 'individual' || !matchesRecipe(position, dish) ||
          !serving.mealId.trim() || ids.has(serving.mealId) || !validQuantity(serving.portions)) {
        throw invalid()
      }
      ids.add(serving.mealId)
    }
  }
  return profileMenu(menu, agenda.profileId)
}

function prepare({ view, profile, menu }: Cook, dates: readonly ISODate[]) {
  const agenda = acceptedFoodAgenda(view, profile)
  // Solo las incompatibilidades admiten buscar otro plato. No inventar recetas ni porciones.
  if (agenda.days.some(day => day.meals.some(meal => meal.issues.some(issue => issue !== 'restricted')))) {
    throw new Denied('La semana necesita revisión antes de combinar las compras.', 409)
  }
  const { diet, allergies } = view.snapshot!.answers
  const diets = [diet, profile.diet]
  const excluded = new Set([...allergies!, ...(profile.allergies ?? [])])
  excluded.delete('Ninguna')
  const rules: FoodProfile = {
    ...profile,
    diet: diets.includes('Vegana') ? 'Vegana' : diets.includes('Vegetariana') ? 'Vegetariana' : 'Variada',
    allergies: excluded.size ? [...excluded] : ['Ninguna'],
  }
  return { monday: agenda.monday, days: selections(menu, agenda, dates), rules }
}

function attendance(request: HouseholdFoodRequest, dates: readonly ISODate[], ids: readonly string[]) {
  const absences = new Map<string, Set<string>>()
  const turns = new Set<string>()
  const shared: DatedMeals[] = []
  const turn = (date: ISODate, slot: string) => {
    if (!dates.includes(date) || !slots.includes(slot)) {
      throw new Denied('Revisa la fecha y el turno de la comida.', 400)
    }
    return date + ':' + slot
  }
  for (const absence of request.absences ?? []) {
    const key = turn(absence.date, absence.slot)
    if (!ids.includes(absence.profileId)) deny()
    const absent = absences.get(key) ?? new Set<string>()
    absent.add(absence.profileId)
    absences.set(key, absent)
  }
  for (const { date, slot, profileIds = ids } of request.shared) {
    const key = turn(date, slot)
    if (profileIds.some(id => !ids.includes(id))) deny()
    if (turns.has(key) || profileIds.length < 2 || new Set(profileIds).size !== profileIds.length) {
      throw new Denied('Revisa los turnos compartidos y sus participantes.', 400)
    }
    const present = ids.filter(id => profileIds.includes(id) && !absences.get(key)?.has(id))
    turns.add(key)
    if (present.length > 1) shared.push({ dates: [date], slots: [slot], profileIds: present })
  }
  return { absences, shared }
}

function project(request: HouseholdFoodRequest) {
  const profileId = request.holder.profile.id
  const verified = checkHousehold(request)
  if (request.stableOrder === true) {
    // El mismo orden alimenta la planificación, las alternativas y las sumas de compras.
    verified.sort(({ profile: a }, { profile: b }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  }
  const active = request.holder.view.snapshot!.active!
  const monday = active.monday
  const period: MenuPeriod = request.period ?? { start: monday, days: 7 }
  const dates = menuDates(period)
  if ('month' in period ? !active.days.some(day => dates.includes(day.date)) : period.start !== monday) {
    throw new Denied('El período no corresponde a la semana aceptada.', 409)
  }
  const people = verified.map(person => prepare(person, dates))
  if (people.some(p => p.monday !== monday)) throw new Denied('Las semanas no coinciden.', 409)
  const profiles = people.map(p => p.rules)
  const agendas = new Map(people.map(p => [p.rules.id, p.days]))
  const { absences, shared } = attendance(request, dates, [...agendas.keys()])
  const proposed = planMenu({ period, profiles, shared })
  const menu: Menu = {
    ...proposed,
    days: proposed.days.map(({ date, dishes }, index) => ({
      date,
      dishes: dishes.flatMap((dish): KitchenDish[] => {
        const absent = absences.get(date + ':' + dish.slot)
        const diners = dish.servings.filter(s => !absent?.has(s.profileId))
        if (!diners.length) return []
        const choices = diners.map(({ profileId }) =>
          agendas.get(profileId)![index].meals.find(meal => meal.slot === dish.slot)!)
        // Preferir la primera elección compatible en el orden de planificación.
        const options = choices[0].title === dish.title ? [dish] :
          [dish, ...dishAlternatives(proposed, profiles, diners[0].mealId)]
        const recipe = choices.map(choice => options.find(option => option.title === choice.title))
          .find(Boolean) ?? dish
        return [{
          slot: dish.slot, cooking: dish.cooking, title: recipe.title, ingredients: recipe.ingredients,
          servings: diners.map(({ profileId }, i) => ({
            profileId, mealId: choices[i].id, portions: choices[i].portions!,
          })),
        }]
      }),
    })),
  }

  // Compartir el turno no da acceso a las preparaciones separadas de otros comensales.
  const cooking = menu.days.flatMap(({ date, dishes }) => dishes.flatMap(dish => {
    if (dish.cooking === 'individual' || !dish.servings.some(s => s.profileId === profileId)) return []
    const portions = Number(dish.servings.reduce((sum, item) => sum + item.portions, 0).toPrecision(12))
    return [{
      date, slot: dish.slot, title: dish.title, cooking: dish.cooking,
      portions, ingredients: recipeAmounts(dish, portions),
    }]
  }))
  return {
    monday,
    ...(request.period && { period: 'month' in period ? { month: period.month } : { start: monday, days: period.days } }),
    personal: profileMenu(menu, profileId),
    cooking,
    shopping: shoppingList(menu, request.stock),
  }
}

/**
 * Proyección interna, sin escrituras. El servidor aporta vistas vigentes y autorizaciones
 * verificadas para la compra del período y los turnos elegidos. No aceptar vistas del cliente.
 */
export function projectHouseholdFood(request: HouseholdFoodRequest) {
  try {
    return project(request)
  } catch (error) {
    if (error instanceof Denied) throw error
    // Los errores internos de validación pueden referirse a preferencias de otro perfil.
    throw new Denied('Revisa los datos de cocina y compras del hogar.', 400)
  }
}
