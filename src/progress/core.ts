import type { ISODate } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import type { Activity, Entry, Period, ProgressData, Scope, TrainingData, WeightUnit } from './types'

// Fechas civiles YYYY-MM-DD. La zona y el día de corte llegan del adaptador.
export function validDate(date: ISODate) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const day = new Date(date + 'T00:00:00Z')
  return Number.isFinite(day.valueOf()) && day.toISOString().slice(0, 10) === date
}

export function shift(date: ISODate, days: number) {
  const day = new Date(date + 'T00:00:00Z')
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

export function start(date: ISODate, period: Period) {
  if (period === 'year') return date.slice(0, 4) + '-01-01'
  if (period === 'month') return date.slice(0, 7) + '-01'
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
  return shift(date, -((weekday + 6) % 7))
}

export function access(view: AccountView, today: ISODate) {
  const { family, snapshot } = view
  const profileId = snapshot?.profile.id
  if (view.status !== 'active' || !family?.id || !profileId ||
      !family.members.some(member => member.id === profileId) ||
      new Set(family.members.map(member => member.id)).size !== family.members.length) {
    throw new Error('Se requiere una membresía familiar activa.')
  }
  if (!validDate(today)) throw new Error('Fecha de consulta inválida.')
  return { family, self: { familyId: family.id, profileId } }
}

export function belongs(row: Scope, scope: Scope) {
  return row.familyId === scope.familyId && row.profileId === scope.profileId
}

export function byDate(a: { date: ISODate }, b: { date: ISODate }) {
  return a.date < b.date ? -1 : a.date > b.date ? 1 : 0
}

export function positive(value: number) {
  return Number.isFinite(value) && value > 0
}

// Las entradas llegan en orden de guardado. Una corrección sustituye el valor de ese día.
export function entriesOf(data: ProgressData, scope: Scope, today: ISODate) {
  return (data.entries ?? []).filter(row =>
    belongs(row, scope) && validDate(row.date) && row.date <= today)
}

export const parts = ['waist', 'abdomen', 'chest', 'arms', 'legs'] as const
const kgPerLb = 0.45359237

export function validEntry(entry: Entry) {
  switch (entry.kind) {
    case 'weight':
      return (entry.unit === 'kg' || entry.unit === 'lb') && positive(entry.value)
        && Number.isFinite(entry.value / kgPerLb)
    case 'measurement': return parts.includes(entry.part) && positive(entry.cm)
    case 'photo': return typeof entry.photoId === 'string' && entry.photoId.trim() !== ''
    default: return false
  }
}

export type Point = Readonly<{ date: ISODate; value: number }>

export function weights(entries: readonly Entry[], unit: WeightUnit) {
  if (unit !== 'kg' && unit !== 'lb') throw new Error('Unidad de peso inválida.')
  const points = new Map<ISODate, Point>()
  for (const item of entries) {
    if (item.kind !== 'weight' || !validEntry(item)) continue
    const value = item.unit === unit ? item.value :
      unit === 'kg' ? item.value * kgPerLb : item.value / kgPerLb
    points.set(item.date, { date: item.date, value: Number(value.toPrecision(12)) })
  }
  return [...points.values()].sort(byDate)
}

export function variation(from?: Point, to?: Point) {
  if (!from || !to || from.date >= to.date) return null
  const delta = Number((to.value - from.value).toPrecision(12))
  return { from: from.date, to: to.date, delta,
    direction: delta < 0 ? 'Bajó' : delta > 0 ? 'Subió' : 'Se mantuvo' } as const
}

// Solo nombres públicos del catálogo de E1. Una nota, meta o título personalizado
// no debe convertirse en texto libre en el tablón.
const titles = new Set(['Resistencia y ritmo', 'Cardio de cuerpo completo', 'Coordinación y ritmo',
  'Fuerza de cuerpo completo', 'Piernas y estabilidad', 'Fuerza y postura'])

export function completed(data: TrainingData, scope: Scope, today: ISODate) {
  // Igual que en las entradas, prevalece el último cierre guardado por Workout.
  const latest = new Map<string, Activity>()
  for (const row of data.sessions ?? []) {
    if (!belongs(row, scope) || row.complete !== true || !validDate(row.date) || row.date > today ||
        typeof row.workoutId !== 'string' || !row.workoutId) continue
    latest.set(row.workoutId, row)
  }
  return [...latest.values()].map(({ date, workoutId, activeMs, title }) => ({
    date, workoutId, title: title && titles.has(title) ? title : 'Entrenamiento',
    activeMs: activeMs !== undefined && Number.isSafeInteger(activeMs) && activeMs >= 0 ? activeMs : null,
  })).sort(byDate)
}

export function totalMinutes(sessions: ReturnType<typeof completed>) {
  if (!sessions.length) return null
  let total = 0
  for (const { activeMs } of sessions) {
    if (activeMs === null) return null
    total += activeMs
  }
  return total / 60_000
}
