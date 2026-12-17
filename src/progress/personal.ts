import type { ISODate } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import { medalsOf } from './awards'
import {
  access, byDate, completed, entriesOf, parts, shift, start, validDate, validEntry, variation, weights,
  type Point,
} from './core'
import type { Entry, Period, ProgressData, Scope, WeightUnit } from './types'

export type ProgressOptions = Readonly<{
  unit?: WeightUnit
  period?: Period
  anchor?: ISODate
  reminders?: Readonly<{ weight?: boolean; measurements?: boolean; photos?: boolean }>
}>

/** El adaptador guarda una entrada por perfil, día y tipo (por zona para medidas). */
export function recordEntry(view: AccountView, today: ISODate, entry: Entry): Scope & Entry {
  const { self } = access(view, today)
  const { date } = entry
  if (!validDate(date) || date > today || !validEntry(entry)) throw new Error('Registro de progreso inválido.')
  switch (entry.kind) {
    case 'weight': return { ...self, date, kind: entry.kind, value: entry.value, unit: entry.unit }
    case 'measurement': return { ...self, date, kind: entry.kind, part: entry.part, cm: entry.cm }
    case 'photo': return { ...self, date, kind: entry.kind, photoId: entry.photoId }
  }
}

function photosOf(entries: readonly Entry[]) {
  const photos = new Map<ISODate, string>()
  for (const row of entries) {
    if (row.kind === 'photo' && validEntry(row)) photos.set(row.date, row.photoId)
  }
  return [...photos].map(([date, photoId]) => ({ date, photoId })).sort(byDate)
}

/** Solo referencias privadas. El almacén debe autorizar también la descarga de cada foto. */
export function comparePhotos(view: AccountView, data: ProgressData, today: ISODate,
  before: ISODate, after: ISODate) {
  const photos = photosOf(entriesOf(data, access(view, today).self, today))
  const first = photos.find(photo => photo.date === before)
  const second = photos.find(photo => photo.date === after)
  return first && second && before < after ? { before: first, after: second } : null
}

function compare(points: readonly Point[], today: ISODate, period: 'week' | 'month') {
  const current = start(today, period)
  const previous = start(shift(current, -1), period)
  return variation(
    points.filter(point => point.date >= previous && point.date < current).at(-1),
    points.filter(point => point.date >= current).at(-1),
  )
}

/** La gráfica cambia de período y unidad sin recortar ni reescribir el historial.
 * Las comparaciones son numéricas, sin atribuir causas ni sugerir metas. */
export function personalProgress(view: AccountView, data: ProgressData, today: ISODate,
  { unit = 'kg', period = 'week', anchor = today, reminders = {} }: ProgressOptions = {}) {
  const { self } = access(view, today)
  if (!validDate(anchor)) throw new Error('Fecha de la gráfica inválida.')
  const entries = entriesOf(data, self, today)
  const weight = weights(entries, unit)
  const photos = photosOf(entries)
  const measurements = parts.map(part => {
    const values = new Map<ISODate, number>()
    for (const row of entries) {
      if (row.kind === 'measurement' && row.part === part && validEntry(row)) values.set(row.date, row.cm)
    }
    const points = [...values].map(([date, value]) => ({ date, value })).sort(byDate)
    return { part, points }
  })
  const sessions = completed(data, self, today)
  const medals = medalsOf(data, self, today)
  const timeline = [
    ...weight.map(point => ({ kind: 'weight', ...point, unit } as const)),
    ...measurements.flatMap(({ part, points }) =>
      points.map(({ date, value }) => ({ kind: 'measurement', date, part, cm: value } as const))),
    ...photos.map(photo => ({ kind: 'photo', ...photo } as const)),
    ...sessions.map(item => ({ kind: 'session', ...item } as const)),
    ...medals.map(item => ({ kind: 'medal', date: item.date, category: item.category } as const)),
  ].sort(byDate)
  const from = start(anchor, period)
  const inChart = (point: Point) => start(point.date, period) === from
  const monday = start(today, 'week')
  const first = start(today, 'month')
  return {
    timeline,
    chart: {
      period, from, unit, weight: weight.filter(inChart),
      measurements: measurements.map(({ part, points }) => ({ part, cm: points.filter(inChart) })),
    },
    comparisons: {
      unit, weekly: compare(weight, today, 'week'), monthly: compare(weight, today, 'month'),
      measurements: measurements.map(({ part, points }) => ({ part, cm: compare(points, today, 'month') })),
    },
    due: {
      weight: reminders.weight === true && !weight.some(point => point.date >= monday),
      measurements: reminders.measurements === true &&
        !measurements.some(({ points }) => points.some(point => point.date >= first)),
      photos: reminders.photos === true && !photos.some(photo => photo.date >= first),
    },
  } as const
}
