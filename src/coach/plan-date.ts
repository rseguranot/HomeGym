import { weekdays, type Plan } from '../contracts'

export const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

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

export function dateLabel(date: string) {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('es', {
    weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC',
  })
}
