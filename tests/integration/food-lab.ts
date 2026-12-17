// Solo Playwright inyecta este módulo. Al cargarlo reconstruye el plan sin escribir en IndexedDB.
import type { Snapshot } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import type { FoodProfile } from '../../src/food/catalog'
import { foodDay, plannedDraft, reviewMeal, type MealReview } from '../../src/food/diary'
import { diaryStore } from '../../src/food/diary-store'
import { recipeAmounts, shoppingList } from '../../src/food/shopping'
import { demoFoodAgenda, demoHouseholdId } from '../../src/food/snapshot'
import { stockStore } from '../../src/food/stock-store'
import { loadFood, type FoodState } from '../../src/integration/food'
import { example } from '../domain/example'

const id = 'perfil-a'
const otherId = 'perfil-b'
const householdId = demoHouseholdId(id)
const profile: FoodProfile = {
  id, householdId, diet: example.diet, allergies: example.allergies, portions: 1,
}

function acceptedSnapshot(profileId: string) {
  const initial: Snapshot = {
    profile: { id: profileId, name: 'Demo', email: profileId + '@example.test' },
    answers: {}, step: 0, revision: 0,
  }
  const week = transition(initial, 0, { type: 'generate', answers: example }, new Date(2026, 11, 31, 12))
  const mealId = week.draft!.days[0].meals[0].id
  const edited = transition(week, week.revision, { type: 'replace', mealId, title: 'Casabe con aguacate' })
  return transition(edited, edited.revision, { type: 'accept' })
}

function acceptedWeek() {
  const accepted = acceptedSnapshot(id)
  const mealId = accepted.active!.days[0].meals[0].id
  const agenda = demoFoodAgenda(accepted, { ...profile, portionsByMeal: { [mealId]: 1.5 } })
  if (agenda.status !== 'ready') throw new Error('Falta revisar la semana de prueba.')
  return { menu: agenda.menu, breakfast: agenda.days[0].meals[0], monday: agenda.monday }
}

const { menu, breakfast, monday } = acceptedWeek()

export async function register() {
  const draft = plannedDraft(menu, id, breakfast.id)
  const review = reviewMeal(await diaryStore.read(id), profile, {
    ...draft, ingredientsVerified: true, estimatedKcal: 270,
  })
  const diary = await diaryStore.confirm(profile, review, true)
  await stockStore.save(id, householdId, {
    householdId,
    pantry: [{ ingredient: 'casabe', quantity: 35.5, unit: 'g' }],
    purchased: [{ ingredient: 'casabe', quantity: 14.5, unit: 'g' }],
  }, 0)
  return diary
}

export async function correct() {
  const diary = await diaryStore.read(id)
  const portions = 0.75
  const review = reviewMeal(diary, profile, {
    ...diary.entries[0], portions, ingredients: recipeAmounts(breakfast, portions), estimatedKcal: 135,
  }, 'edit')
  await diaryStore.confirm(profile, review, true)
  return review
}

export function retry(review: MealReview) {
  return diaryStore.confirm(profile, review, true)
}

export async function read() {
  const diary = await diaryStore.read(id)
  const day = foodDay(diary, menu, monday)
  const stock = await stockStore.read(id, householdId)
  const { general } = shoppingList(menu, stock.stock)
  return {
    diary, estimatedKcal: day.estimatedKcal, pending: day.pending.length,
    stock, corn: general.find(item => item.ingredient === 'casabe'),
    otherDiary: await diaryStore.read(otherId),
    otherProfile: await stockStore.read(otherId, householdId),
    otherHousehold: await stockStore.read(id, demoHouseholdId(otherId)),
  }
}

// La integración parte de otros perfiles, sin las porciones ni los registros del ensayo directo.
function loadMenu(profileId = 'menu-principal') {
  return loadFood({ mode: 'demo', snapshot: acceptedSnapshot(profileId) })
}

function ready(state: FoodState) {
  if (state.status !== 'ready') throw new Error('El menú sigue pendiente de revisión.')
  return state
}

export async function configureMenu() {
  const initial = await loadMenu()
  const start = initial.plan.agenda.monday
  const base = ready(await initial.change({ type: 'portions', portions: 1 }))
  const mealId = base.day(start).planned[0].id
  const adjusted = await base.change({ type: 'portion', mealId, portions: 1.5 })
  const extended = ready(await adjusted.change({ type: 'period', period: { start, days: 14 } }))
  const firstWeek = extended.plan.menu.days.slice(0, 7).flatMap(day => day.dishes)
  const excluded = ready(await extended.change({
    type: 'exclude',
    rule: { kind: 'ingredient', name: 'huevo', from: start, duration: 'week' },
  }))
  const stocked = ready(await excluded.saveStock({
    householdId: excluded.plan.profile.householdId,
    // El tomate está en ambas semanas y permite detectar si se descuenta dos veces.
    pantry: [{ ingredient: 'tomate', unit: 'g', quantity: 40 }],
  }))
  return {
    status: initial.status, mealId, hadEgg: firstWeek.some(dish => dish.ingredients.includes('huevo')),
    purchases: stocked.purchases, entries: stocked.diary.entries.length,
  }
}

export async function recordHalf() {
  const state = ready(await loadMenu())
  const first = state.day(state.plan.agenda.monday).planned[0]
  const portions = first.portions / 2
  const review = state.review({
    ...state.draft(first.id), portions, ingredients: recipeAmounts(first, portions),
    ingredientsVerified: true, estimatedKcal: 135,
  })
  await state.confirm(review, true)
}

export async function readMenu() {
  const state = ready(await loadMenu())
  const other = await loadMenu('menu-pendiente')
  const { agenda, period, profile, exclusions, menu } = state.plan
  return {
    period, base: profile.portions, exclusions, menu, next: state.nextWeek(),
    breakfast: state.day(agenda.monday).planned[0],
    entries: state.diary.entries, purchases: state.purchases,
    other: {
      status: other.status, profileId: other.plan.agenda.profileId,
      period: other.plan.period, exclusions: other.plan.exclusions,
    },
  }
}
