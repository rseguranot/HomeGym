import type { ISODate } from '../contracts'

export type MenuPeriod =
  | { readonly start: ISODate; readonly days: 7 | 14 }
  | { readonly month: string } // YYYY-MM

// Fechas civiles del perfil. UTC solo se usa para la aritmética de calendario.
function civilDate(date: ISODate) {
  const value = new Date(date + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value.getTime()) ||
      value.toISOString().slice(0, 10) !== date) throw new Error('Fecha de menú inválida.')
  return value
}

export function weekday(date: ISODate) {
  return (civilDate(date).getUTCDay() + 6) % 7
}

export function mondayOf(date: ISODate) {
  const value = civilDate(date)
  value.setUTCDate(value.getUTCDate() - weekday(date))
  return value.toISOString().slice(0, 10)
}

export function sundayOf(date: ISODate) {
  const value = civilDate(date)
  value.setUTCDate(value.getUTCDate() + 6 - weekday(date))
  return value.toISOString().slice(0, 10)
}

export function menuDates(period: MenuPeriod): ISODate[] {
  const start = civilDate('month' in period ? period.month + '-01' : period.start)
  let count: number
  if ('month' in period) {
    const end = new Date(start)
    end.setUTCMonth(start.getUTCMonth() + 1, 0)
    count = end.getUTCDate()
  } else {
    if (period.days !== 7 && period.days !== 14) throw new Error('Elige 7 o 14 días.')
    count = period.days
  }
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(start)
    date.setUTCDate(start.getUTCDate() + i)
    return date.toISOString().slice(0, 10)
  })
}
