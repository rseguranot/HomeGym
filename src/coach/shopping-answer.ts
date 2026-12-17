import { mondayOf } from '../food/calendar'
import { shoppingList, type Stock } from '../food/shopping'
import type { FoodPlan } from '../integration/food-plan'
import { dateLabel, plain } from './plan-date'

const numbers = new Intl.NumberFormat('es-DO', { maximumSignificantDigits: 12 })

export function shoppingAnswer(text: string, plan: FoodPlan, stock: Stock | undefined, today: string, profileId: string) {
  const unavailable = 'No pude consultar tu lista. Vuelve a abrir Compras.'
  if (plan.agenda.profileId !== profileId) return unavailable
  if (plan.status === 'review') return 'Confirma las porciones en Alimentación para calcular tu lista de compras.'
  const { menu } = plan
  if (!stock || stock.householdId !== menu.householdId || menu.profileIds.length !== 1 ||
      menu.profileIds[0] !== profileId || plan.profile.id !== profileId) return unavailable

  const q = plain(text).replace(/[^a-z0-9]+/g, ' ').trim()
  const weekly = /\besta semana\b/.test(q)
  const fresh = /\bfrescos?\b/.test(q)
  const ingredient = q.replace(/\b(?:para )?esta semana\b/g, '').trim().match(/\bcomprar de (.+)$/)?.[1]
  const start = mondayOf(today)
  const days = weekly ? menu.days.filter(day => mondayOf(day.date) === start) : menu.days
  if (!days.length) return 'Tu menú no incluye esta semana. Puedes consultar la lista general de compras.'

  // Las existencias ya destinadas a semanas anteriores no se vuelven a descontar.
  let available = stock
  if (weekly && menu.days[0].date < start) {
    const prior = menu.days.filter(day => day.date < start)
    available = { householdId: menu.householdId, pantry: shoppingList({ ...menu, days: prior }, stock).leftovers }
  }
  const items = shoppingList({ ...menu, days }, available).general
    .filter(item => (!fresh || item.fresh) && (!ingredient || plain(item.ingredient) === ingredient))
  const range = 'Del ' + dateLabel(days[0].date) + ' al ' + dateLabel(days[days.length - 1].date) + '. '
  if (ingredient && !items.length) return range + 'Ese ingrediente no figura en tu lista.'
  const needed = items.filter(item => item.toBuy > 0).sort((a, b) => a.ingredient.localeCompare(b.ingredient, 'es'))
  if (!needed.length) return range + (ingredient ? 'Ya tienes suficiente ' + items[0].ingredient + '.' :
    fresh ? 'Ya tienes todos los productos frescos de tu lista.' : 'Ya tienes todo lo de tu lista.')
  return range + 'Te falta comprar ' + needed.map(({ ingredient, unit, toBuy }) =>
    ingredient + ' · ' + numbers.format(toBuy) + ' ' + (unit === 'unidad' && toBuy !== 1 ? 'unidades' : unit)
  ).join(', ') + '.'
}
