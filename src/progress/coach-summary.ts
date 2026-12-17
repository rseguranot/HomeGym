import { byDate, parts, positive, validDate } from './core'
import { displayWeight, journalTrends, type Journal, type JournalRecord } from './journal'
import type { BodyPart, WeightUnit } from './types'

type Metric = 'weight' | BodyPart
type Trend = ReturnType<typeof journalTrends>[number]
const priority = ['weight', ...parts] as const
const names: Record<Metric, string> = {
  weight: 'peso', waist: 'cintura', abdomen: 'abdomen', chest: 'pecho', arms: 'brazos', legs: 'piernas',
}
const number = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2, useGrouping: false })
const full = new Intl.DateTimeFormat('es-DO', { timeZone: 'UTC', dateStyle: 'long' })
const short = new Intl.DateTimeFormat('es-DO', { timeZone: 'UTC', day: 'numeric', month: 'long' })

function date(day: string, reference?: string) {
  const sameYear = reference?.slice(0, 4) === day.slice(0, 4)
  return (sameYear ? short : full).format(new Date(day + 'T00:00:00Z'))
}

function amount(value: number, unit: WeightUnit | 'cm') {
  return (value < 0.01 ? 'menos de 0.01' : number.format(value)) + ' ' + unit
}

// La bitácora admite una corrección por fecha. No completar medidas faltantes con ceros.
function adultDays(records: Journal['records'], today: string) {
  const days = new Map<string, JournalRecord>()
  for (const row of records) {
    if (!validDate(row.date) || row.date > today || row.date.startsWith('0000-')) continue
    if (row.adult !== true) continue
    const measures: Partial<Record<BodyPart, number>> = {}
    for (const part of parts) {
      const cm = row.measures?.[part]
      if (cm !== undefined && positive(cm)) measures[part] = cm
    }
    days.set(row.date, { date: row.date, adult: true, weight: row.weight, measures })
  }
  return [...days.values()].sort(byDate).reverse()
}

function latestValue(days: Journal['records'], key: Metric, unit: WeightUnit) {
  for (const day of days) {
    const value = key === 'weight' ? displayWeight(day, unit) : day.measures?.[key]
    if (value !== undefined) return { date: day.date, value }
  }
}

function comparisons(changes: Trend[], unit: WeightUnit | 'cm', brief: boolean, value: string) {
  // Al cruzar de mes, una sola lectura puede servir para ambos períodos.
  const week = changes.find(item => item.period === 'week')
  const month = changes.find(item => item.period === 'month')
  const same = !!week && week.change.from === month?.change.from
  const lines: string[] = []
  for (const { period, change } of changes) {
    if (same && period === 'month') continue
    if (brief && period === 'last' && (week || month)) continue
    const stable = brief ? ' en ' + value : ' igual'
    const verb = change.direction + (change.delta ? ' ' + amount(Math.abs(change.delta), unit) : stable)
    const from = date(change.from, change.to)
    if (period === 'last') {
      const sameMonth = change.from.slice(0, 7) === change.to.slice(0, 7)
      const first = sameMonth ? Number(change.from.slice(8)) : from
      lines.push(verb + ' entre los dos últimos registros, del ' + first + ' al ' + date(change.to))
    } else {
      const label = same ? 'de la semana anterior y del mes anterior' :
        period === 'week' ? 'de la semana anterior' : 'del mes anterior'
      lines.push(verb + ' frente al registro ' + label + (brief ? '' : ', del ' + from))
    }
  }
  return (brief ? lines.join(' y ').toLowerCase() : lines.join('. ')) + '.'
}

/** Resumen personal. El adaptador suministra la bitácora del perfil consultado. */
export function coachSummary(records: Journal['records'], age: number, unit: WeightUnit, today: string,
  metric: 'weight' | BodyPart | 'all'): string {
  if (!Number.isInteger(age) || age < 18 || age > 110)
    return 'Puedes consultar tu actividad y tu constancia en Progreso.'
  if (!validDate(today)) return 'No pude verificar la fecha de hoy.'

  const days = adultDays(records, today)
  const trends = journalTrends(days, age, unit, today)
  const replies: string[] = []
  for (const key of priority) {
    if (metric !== 'all' && metric !== key) continue
    const latest = latestValue(days, key, unit)
    if (!latest) continue
    const suffix = key === 'weight' ? unit : 'cm'
    const value = amount(latest.value, suffix)
    const changes = trends.filter(item => item.metric === key)
    const subject = key === 'weight' ? 'Tu peso' : 'La medida de ' + names[key]
    if (!changes.length) {
      replies.push('Tu único registro de ' + names[key] + ' es de ' + value + ', del ' + date(latest.date) + '.')
    } else if (metric === 'all') {
      const when = changes[0].period === 'last' ? '' : ' al ' + date(latest.date, today)
      replies.push(subject + when + ' ' + comparisons(changes, suffix, true, value))
    } else {
      const lines = [subject + ' fue de ' + value + ' el ' + date(latest.date) + '.']
      const reference = key === 'weight' ? 'week' : 'month'
      if (!changes.some(item => item.period === reference))
        lines.push(key === 'weight' ? 'Faltan datos para comparar con la semana anterior.' :
          'Faltan datos para comparar con el mes anterior.')
      lines.push(comparisons(changes, suffix, false, value))
      replies.push(lines.join(' '))
    }
    if (replies.length === 3) break
  }
  if (replies.length) return replies.join(' ')
  return metric === 'all' ? 'Aún no tengo registros de peso ni de medidas.' :
    'Aún no tengo registros de ' + names[metric] + '.'
}
