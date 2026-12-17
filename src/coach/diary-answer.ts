import { weekdays } from '../contracts'
import { mondayOf, sundayOf, weekday } from '../food/calendar'
import { slots } from '../food/catalog'
import type { FoodDiary } from '../food/diary'
import { shift } from '../progress/core'

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const formatter = new Intl.DateTimeFormat('es-DO', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
})
const label = (date: string) => formatter.format(new Date(date + 'T00:00:00Z'))
const clarify = 'Indica un día o una semana para consultar tus comidas confirmadas.'

export function diaryAnswer(question: string, diary: FoodDiary, profileId: string, age: number, today: string) {
  if (!profileId || diary.profileId !== profileId || diary.entries.some(row => row.profileId !== profileId))
    return 'No pude verificar el diario de este perfil.'
  const text = plain(question).replace(/\b(?:de|por) la manana\b/g, ' matutina ')
  const names = weekdays.map(plain)
  const tokens = new Set(text.split(/[^a-z]+/))
  const days = names.flatMap((name, i) => tokens.has(name) ? [i] : [])
  const week = /\bsemana\b/.test(text)
  const previous = /\bsemana (pasada|anterior)\b/.test(text)
  const offset = tokens.has('anteayer') ? 2 : tokens.has('ayer') || tokens.has('anoche') ? 1 : 0
  const current = /\bhoy\b/.test(text)
  if (days.length + Number(offset > 0) + Number(current) > 1 ||
      (week && (current || offset)) || /\b(manana|mes|proxim[ao]|futur[ao]|pasado|anteriormente|semana pasada y esta)\b|[0-9]/.test(text))
    return clarify
  const monday = shift(mondayOf(today), previous ? -7 : 0)
  const whole = week && !days.length
  const start = whole ? monday : days.length ? shift(monday, days[0]) : shift(today, -offset)
  const end = whole && previous ? sundayOf(monday) : whole ? today : start
  if (start > today) return 'Esa fecha todavía no ha llegado. Puedes consultar el menú previsto.'
  const snack = /\bmer(?:iend|end)/
  const filters = [/\bdesayun/, snack, /\balm(?:orz|uerz)/, snack, /\bcen(?:as?|e|amos|ado)\b/]
  const requested = filters.map(re => re.test(text))
  if (tokens.has('anoche') && !requested.some(Boolean)) requested[4] = true
  if (text.includes('matutina')) requested[3] = false
  if (/\b(?:tarde|vespertina)\b/.test(text)) requested[1] = false
  const rows = diary.entries.filter(row => row.date >= start && row.date <= end &&
    (!requested.some(Boolean) || requested[slots.indexOf(row.slot)]))
    .sort((a, b) => a.date.localeCompare(b.date) || slots.indexOf(a.slot) - slots.indexOf(b.slot))
  const period = start === end ? label(start) : label(start) + ' al ' + label(end)
  if (!rows.length) return 'Sin comidas confirmadas para esa consulta (' + period + '). Puedes registrarlas en Alimentación.'
  const lines = rows.slice(0, 5).map(row => (whole ? weekdays[weekday(row.date)] + ' · ' : '') + row.slot + ' · ' + row.title)
  if (rows.length > lines.length) lines.push('Puedes revisar el resto en Alimentación')
  if (/\b(calorias?|kcal)\b/.test(text) && Number.isInteger(age) && age >= 18 && age <= 110) {
    const total = rows.reduce((sum, row) => sum + row.estimatedKcal, 0)
    lines.push(Math.round(total) + ' kcal estimadas solo de lo confirmado')
  }
  const count = rows.length === 1 ? 'Una comida confirmada' : rows.length + ' comidas confirmadas'
  return 'Tu diario del ' + period + '. ' + count + '. ' + lines.join('. ') + '.'
}
