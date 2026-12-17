import { weekdays, type Plan } from '../contracts'
import type { FoodDiary } from '../food/diary'
import type { FoodPlan } from '../integration/food-plan'
import { menuRows } from '../integration/menu-rows'

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function requestedDate(text: string, plan: Plan, today: string, selected = today) {
  const query = plain(text).replace(/\b(?:por|de|en) la manana\b/g, '')
  const index = weekdays.findIndex(name => query.includes(plain(name)))
  if (index >= 0) return plan.days[index].date
  const delta = /\bpasado manana\b/.test(query) ? 2 : /\bmanana\b/.test(query) ? 1 :
    /\bayer\b/.test(query) ? -1 : /\bhoy\b/.test(query) ? 0 : undefined
  if (delta === undefined) return selected
  const date = new Date(today + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + delta)
  return date.toISOString().slice(0, 10)
}

export function menuAnswer(text: string, date: string, plan: FoodPlan, diary?: FoodDiary) {
  const when = new Date(date + 'T00:00:00Z').toLocaleDateString('es', {
    weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC',
  })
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
