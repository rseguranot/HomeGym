import { profileMenu, recipeAmounts } from '../food'
import type { FoodDiary } from '../food/diary'
import type { FoodPlan } from './food-plan'

export function menuRows(plan: FoodPlan, date: string, diary?: FoodDiary) {
  if (diary && (diary.profileId !== plan.agenda.profileId ||
      diary.entries.some(item => item.profileId !== plan.agenda.profileId))) return undefined
  const meals =
    plan.status === 'ready'
      ? profileMenu(plan.menu, plan.profile.id).find((d) => d.date === date)?.meals
      : plan.agenda.days.find((d) => d.date === date)?.meals
  return meals?.map((meal) => {
    const snack = meal.slot.startsWith('Merienda') && meal.ingredients.length === 1
    const amount = snack ? recipeAmounts(meal, meal.portions ?? 1)[0] : undefined
    const quantity = amount?.quantity.toLocaleString('es-DO', { maximumSignificantDigits: 12 })
    const serving = amount && (amount.unit === 'unidad'
      ? quantity + (amount.quantity > 1 ? ' unidades' : ' unidad')
      : quantity + ' ' + amount.unit)
    return {
      ...meal,
      serving: serving && (meal.portions ? serving : serving + ' de ejemplo'),
      done: plan.status === 'ready' &&
        !!diary?.entries.some((entry) => entry.date === date && entry.slot === meal.slot),
    }
  })
}
