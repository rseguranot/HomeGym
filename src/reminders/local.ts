import type { ISODate } from '../contracts'

export interface LocalTime {
  readonly date: ISODate
  readonly time: string
}

export type QuietHours = Readonly<{ start: string; end: string }>

export const localTimePattern = /^([01]\d|2[0-3]):[0-5]\d$/

export function quietHours(value: unknown): QuietHours | undefined {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 2 ||
      !Object.hasOwn(value, 'start') || !Object.hasOwn(value, 'end')) return
  const { start, end } = value as Partial<QuietHours>
  if (typeof start !== 'string' || typeof end !== 'string' || start === end ||
      !localTimePattern.test(start) || !localTimePattern.test(end)) return
  return { start, end }
}

// Los valores representan el calendario del perfil. UTC sirve solo para operar
// con fechas civiles, sin consultar la hora ni el huso horario del dispositivo.
export function civilDate(date: ISODate) {
  const value = new Date(date + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value.getTime()) ||
      value.toISOString().slice(0, 10) !== date) {
    throw new Error('Se necesita una fecha local válida en formato AAAA-MM-DD.')
  }
  return value
}

function shift(date: Date, days: number) {
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function sundayOf(monday: ISODate) {
  const date = civilDate(monday)
  if (date.getUTCDay() !== 1) throw new Error('La semana del plan debe comenzar en lunes.')
  return shift(date, 6)
}

export function validateTime(time: string) {
  if (typeof time !== 'string' || !localTimePattern.test(time)) {
    throw new Error('Se necesita una hora local válida en formato HH:mm.')
  }
}

export function beforeWorkout(date: ISODate, time: string): LocalTime {
  validateTime(time)
  const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) - 15
  const withinDay = (minutes + 1440) % 1440
  const hour = String(Math.floor(withinDay / 60)).padStart(2, '0')
  const minute = String(withinDay % 60).padStart(2, '0')
  return { date: minutes < 0 ? shift(civilDate(date), -1) : date, time: hour + ':' + minute }
}

export function compareTime(a: LocalTime, b: LocalTime) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (a.time !== b.time) return a.time < b.time ? -1 : 1
  return 0
}
