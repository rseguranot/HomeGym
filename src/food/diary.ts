import type { ISODate } from '../contracts'
import { mondayOf } from './calendar'
import { key, profileRules, slots, validQuantity, type FoodProfile } from './catalog'
import { profileMenu, type Menu } from './menu'
import { recipeAmounts, type Amount } from './shopping'

export interface MealDraft {
  readonly id: string // Clave estable de esta ingesta, también en reintentos.
  readonly profileId: string
  readonly date: ISODate
  readonly slot: string
  readonly source: 'menu' | 'photo' | 'voice' | 'text' | 'coach'
  readonly title: string
  readonly ingredients: readonly Amount[]
  readonly ingredientsVerified: boolean
  readonly portions?: number
  readonly portionUncertain?: boolean
  readonly estimatedKcal?: number // Total revisado de la ingesta, ya incluye las porciones.
}

export interface ConfirmedMeal extends MealDraft {
  readonly portions: number
  readonly estimatedKcal: number
}

export interface FoodDiary {
  readonly profileId: string
  readonly revision: number
  readonly entries: readonly ConfirmedMeal[]
}

export function emptyDiary(profileId: string): FoodDiary {
  if (!profileId.trim()) throw new Error('Falta el perfil.')
  return { profileId, revision: 0, entries: [] }
}

export function plannedDraft(menu: Menu, profileId: string, mealId: string): MealDraft {
  for (const day of profileMenu(menu, profileId)) {
    const meal = day.meals.find(item => item.id === mealId)
    if (meal) return {
      id: mealId, profileId, date: day.date, slot: meal.slot, source: 'menu', title: meal.title,
      ingredients: recipeAmounts(meal, meal.portions), ingredientsVerified: false, portions: meal.portions,
    }
  }
  throw new Error('La comida no pertenece al menú del perfil.')
}

function total(entries: readonly ConfirmedMeal[], initial = 0) {
  const sum = entries.reduce((sum, entry) => sum + entry.estimatedKcal, initial)
  if (!Number.isFinite(sum)) throw new Error('Total fuera de rango.')
  return Number(sum.toPrecision(12))
}

function sameMeal(saved: ConfirmedMeal, draft: MealDraft) {
  return saved.id === draft.id && saved.profileId === draft.profileId && saved.date === draft.date &&
    saved.slot === draft.slot && saved.title === draft.title && saved.source === draft.source &&
    saved.portions === draft.portions && saved.estimatedKcal === draft.estimatedKcal &&
    draft.ingredientsVerified && !draft.portionUncertain &&
    saved.ingredients.length === draft.ingredients.length && saved.ingredients.every((item, i) => {
      const other = draft.ingredients[i]
      return item.ingredient === other.ingredient && item.unit === other.unit && item.quantity === other.quantity
    })
}

export type ReviewIssue = 'portion' | 'ingredients' | 'restriction' | 'calories'

export interface MealReview {
  readonly mode: 'add' | 'edit'
  readonly revision: number
  readonly draft: MealDraft
  readonly issues: readonly ReviewIssue[]
  readonly projectedKcal?: number
}

export function reviewMeal(diary: FoodDiary, profile: FoodProfile, draft: MealDraft,
  mode: MealReview['mode'] = 'add'): MealReview {
  if (profile.id !== diary.profileId || draft.profileId !== diary.profileId) {
    throw new Error('La comida y el registro deben pertenecer al mismo perfil.')
  }
  mondayOf(draft.date)
  if (!draft.id.trim() || !draft.title.trim() || !slots.includes(draft.slot)) {
    throw new Error('Revisa la identificación, el plato y la comida del día.')
  }
  const prior = diary.entries.find(entry => entry.id === draft.id)
  if ((mode !== 'edit' && mode !== 'add') || (mode === 'edit') !== Boolean(prior)) {
    throw new Error('Revisa si corresponde agregar o corregir la comida.')
  }
  const rules = profileRules(profile)
  const issues: ReviewIssue[] = []
  if (draft.portionUncertain || !validQuantity(draft.portions ?? 0)) issues.push('portion')
  if (draft.ingredientsVerified !== true || !draft.ingredients.length || draft.ingredients.some(item =>
    !rules.known(item.ingredient) || !validQuantity(item.quantity) || !['g', 'ml', 'unidad'].includes(item.unit))) {
    issues.push('ingredients')
  }
  if (draft.ingredients.some(item => rules.restricted(item.ingredient))) issues.push('restriction')
  const kcal = draft.estimatedKcal
  if (kcal === undefined || !Number.isFinite(kcal) || kcal < 0) issues.push('calories')
  const others = diary.entries.filter(entry => entry.date === draft.date && entry.id !== draft.id)
  return {
    mode, revision: diary.revision, issues,
    draft: { ...draft, ingredients: draft.ingredients.map(item => ({ ...item, ingredient: key(item.ingredient) })) },
    projectedKcal: issues.length ? undefined : total(others, kcal),
  }
}

export function confirmMeal(diary: FoodDiary, profile: FoodProfile, review: MealReview, confirmed: boolean): FoodDiary {
  if (confirmed !== true) return diary
  const { draft, mode, revision } = review
  if (diary.profileId !== profile.id || draft.profileId !== profile.id) throw new Error('Perfil incorrecto.')
  const prior = diary.entries.find(entry => entry.id === draft.id)
  if (prior && sameMeal(prior, draft)) return diary
  if (revision !== diary.revision) throw new Error('El registro cambió. Vuelve a revisar la comida.')
  // Verificar de nuevo por si las restricciones cambiaron después de la consulta.
  const checked = reviewMeal(diary, profile, draft, mode)
  if (review.issues.length || checked.issues.length) throw new Error('Completa la revisión de la comida.')
  const meal = checked.draft as ConfirmedMeal
  const entries = prior ? diary.entries.map(entry => entry === prior ? meal : entry) : [...diary.entries, meal]
  return { ...diary, revision: revision + 1, entries }
}

export function removeMeal(diary: FoodDiary, profileId: string, mealId: string): FoodDiary {
  if (diary.profileId !== profileId) throw new Error('Perfil incorrecto.')
  const entries = diary.entries.filter(entry => entry.id !== mealId)
  return entries.length === diary.entries.length ? diary : { ...diary, revision: diary.revision + 1, entries }
}

// Vista derivada. Al corregir o eliminar se actualiza el contexto de las sugerencias pendientes.
export function foodDay(diary: FoodDiary, menu: Menu, date: ISODate, referenceKcal?: number) {
  const day = profileMenu(menu, diary.profileId).find(item => item.date === date)
  if (!day) throw new Error('La fecha no está en el menú.')
  if (referenceKcal !== undefined && !validQuantity(referenceKcal)) throw new Error('Revisa la referencia del día.')
  const entries = diary.entries.filter(entry => entry.date === date)
  const estimatedKcal = total(entries)
  return {
    date, revision: diary.revision, planned: day.meals, entries, estimatedKcal,
    remainingKcal: referenceKcal === undefined ? undefined : Number((referenceKcal - estimatedKcal).toPrecision(12)),
    pending: day.meals.filter(meal => !entries.some(entry => entry.slot === meal.slot)),
  }
}
