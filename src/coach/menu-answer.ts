import { dateLabel, plain } from './plan-date'
import type { FoodDiary } from '../food/diary'
import type { FoodPlan } from '../integration/food-plan'
import { menuRows } from '../integration/menu-rows'

export function menuAnswer(text: string, date: string, plan: FoodPlan, diary?: FoodDiary) {
  const when = dateLabel(date)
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
  return (plan.status === 'review' ? 'Porciones por confirmar. ' : '') + 'Menú del ' + when + '. ' +
    selected.map(m => m.slot + ' · ' + m.title + (m.serving ? ' · ' + m.serving : '') +
      (m.done ? ' (registrada)' : '')).join('. ')
}
