import { recipeGuide } from '../food/recipes'
import { recipeAmounts } from '../food/shopping'
import { dateLabel, plain } from './plan-date'
import type { FoodDiary } from '../food/diary'
import type { FoodPlan } from '../integration/food-plan'
import { menuRows } from '../integration/menu-rows'

export function isRecipeQuestion(text: string) {
  const q = plain(text).replace(/[^a-z0-9]+/g, ' ')
  return /\b(?:recetas?|ingredientes?|preparacion|paso a paso|cuanto tarda)\b/.test(q) ||
    /\bcomo (?:se )?(?:preparo|prepara|preparar|cocinar|cocino|cocina)\b/.test(q)
}

export function menuAnswer(text: string, date: string, plan: FoodPlan, diary?: FoodDiary) {
  const when = dateLabel(date)
  if (plan.status === 'ready' && (plan.profile.id !== plan.agenda.profileId ||
      plan.profile.householdId !== plan.agenda.householdId || plan.menu.householdId !== plan.profile.householdId))
    return 'No pude verificar tu menú.'
  const rows = menuRows(plan, date, diary)
  if (!rows?.length) return 'No hay menú para el ' + when + '.'
  const q = plain(text)
  const slots = new Set<string>()
  if (/\bdesayun/.test(q)) slots.add('Desayuno')
  if (/\b(?:almuer|almorz)/.test(q)) slots.add('Almuerzo')
  if (/\bcen(?:a|o)/.test(q)) slots.add('Cena')
  if (/\b(?:meriend|merend|snack|picadera)/.test(q)) {
    const morning = /\b(?:la manana|matutina)\b/.test(q)
    const afternoon = /\b(?:tarde|vespertina)\b/.test(q)
    if (morning || !afternoon) slots.add('Merienda de la mañana')
    if (afternoon || !morning) slots.add('Merienda de la tarde')
  }
  const selected = rows.filter(row => !slots.size || slots.has(row.slot))
  if (isRecipeQuestion(text)) {
    if (selected.length !== 1) return slots.size === 2 && slots.has('Merienda de la mañana')
      ? '¿Quieres la receta de la merienda de la mañana o de la tarde? Incluye el turno en tu pregunta.'
      : 'Dime una comida a la vez. Por ejemplo, «¿Cómo preparo la cena del lunes?».'
    const [dish] = selected
    const title = dish.slot + ' del ' + when + ' · ' + dish.title + '. '
    if (plan.status !== 'ready' || !dish.portions)
      return title + 'Confirma las porciones en Alimentación para consultar la receta con tus cantidades.'
    const guide = recipeGuide(dish.title, dish.portions, dish.ingredients)
    if (!guide) return title + 'Todavía no tengo los pasos de este plato.'
    const time = guide.minutes + ' min · ' + guide.difficulty + ', sin contar la cocción previa.'
    const amount = dish.portions + (dish.portions === 1 ? ' porción' : ' porciones')
    const ingredients = recipeAmounts(dish, dish.portions).map(({ ingredient, quantity, unit }) =>
      ingredient + ' · ' + quantity + ' ' + (unit === 'unidad' && quantity > 1 ? 'unidades' : unit))
    const parts = [title + time, 'Ingredientes para ' + amount + '. ' + ingredients.join(', ') + '.']
    return [...parts, ...guide.steps].join(' ')
  }
  return (plan.status === 'review' ? 'Porciones por confirmar. ' : '') + 'Menú del ' + when + '. ' +
    selected.map(m => m.slot + ' · ' + m.title + (m.serving ? ' · ' + m.serving : '') +
      (m.done ? ' (registrada)' : '')).join('. ')
}
