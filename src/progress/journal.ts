import { openDB, type DBSchema } from 'idb'
import { byDate, parts, shift, start, validDate, validEntry, variation, weights, type Point } from './core'
import type { BodyPart, WeightUnit } from './types'

export type JournalDay = Readonly<{
  date: string
  weight?: { readonly unit: WeightUnit; readonly value: number }
  measures?: Partial<Record<BodyPart, number>>
}>

export type JournalRecord = JournalDay & { readonly adult: boolean }
export type Journal = { readonly revision: number; readonly records: readonly JournalRecord[] }

interface JournalDB extends DBSchema {
  journals: { key: string; value: Journal }
}

export class JournalConflict extends Error {}

function profileKey(profileId: string) {
  if (typeof profileId !== 'string' || !profileId.trim()) throw new Error('Falta el perfil de la bitácora.')
  return profileId
}

export const unitEvent = 'homegym:unit'

export function readUnit(profileId: string): WeightUnit {
  try {
    return localStorage.getItem('hg-demo-unit:' + profileKey(profileId)) === 'kg' ? 'kg' : 'lb'
  } catch {
    return 'lb'
  }
}

function database(profileId: string) {
  profileKey(profileId)
  return openDB<JournalDB>('homegym-demo-journal', 1, {
    upgrade(db) { db.createObjectStore('journals') },
  })
}

const empty = (): Journal => ({ revision: 0, records: [] })

export async function readJournal(profileId: string): Promise<Journal> {
  const db = await database(profileId)
  try {
    return await db.get('journals', profileId) ?? empty()
  } finally {
    db.close()
  }
}

// La comprobación de la revisión y la escritura deben ocurrir en la misma transacción.
async function update(profileId: string, revision: number, edit: (current: Journal) => Journal) {
  const db = await database(profileId)
  try {
    const tx = db.transaction('journals', 'readwrite')
    const current = await tx.store.get(profileId) ?? empty()
    if (current.revision !== revision) throw new JournalConflict('La bitácora cambió. Vuelve a cargarla.')
    const next = edit(current)
    await Promise.all([tx.store.put(next, profileId), tx.done])
    return next
  } finally {
    db.close()
  }
}

export function displayWeight(day: JournalDay, unit: WeightUnit): number | undefined {
  if (!day.weight) return
  const { value, unit: original } = day.weight
  return weights([{ kind: 'weight', date: day.date, value, unit: original }], unit)[0]?.value
}

function checkedDay(input: JournalDay, today: string, age: number): JournalDay {
  const { date, weight } = input
  if (!Number.isInteger(age) || age < 15 || age > 110) throw new Error('Revisa la edad del perfil.')
  if (!validDate(today) || !validDate(date) || date.startsWith('0000-') || date > today)
    throw new Error('Elige una fecha válida hasta hoy.')
  const measures: Partial<Record<BodyPart, number>> = {}
  for (const part of parts) {
    const cm = input.measures?.[part]
    if (cm === undefined) continue
    if (!validEntry({ kind: 'measurement', date, part, cm }))
      throw new Error('Ingresa las medidas en centímetros con valores mayores que cero.')
    measures[part] = cm
  }
  if (weight !== undefined) {
    const kg = displayWeight(input, 'kg')
    if (kg === undefined || kg < 20 || kg > 500)
      throw new Error('Revisa el peso. Usa entre 20 y 500 kg o su equivalente en libras.')
    return { date, weight: { unit: weight.unit, value: weight.value }, measures }
  }
  if (!Object.keys(measures).length) throw new Error('Ingresa el peso o al menos una medida.')
  return { date, measures }
}

// Validar y copiar la entrada antes de que la versión local espere por IndexedDB.
function prepareEdit(input: JournalDay, age: number, today: string, originalDate?: string) {
  const day = checkedDay(input, today, age)
  return ({ revision, records }: Journal): Journal => {
    const original = records.find(record => record.date === originalDate)
    if (originalDate !== undefined && !original) throw new Error('No se encontró el registro.')
    if (records.some(record => record !== original && record.date === day.date))
      throw new Error('Ya hay un registro para esa fecha. Puedes editarlo en el historial.')
    // Corregir un registro de adolescencia después de los 18 no lo habilita para comparaciones.
    const adult = age >= 18 && (!original || original.adult)
    const next = [...records.filter(record => record !== original), { ...day, adult }].sort(byDate)
    return { revision: revision + 1, records: next }
  }
}

export function editJournal(current: Journal, input: JournalDay, age: number, today: string,
  originalDate?: string): Journal {
  return prepareEdit(input, age, today, originalDate)(current)
}

export function deleteJournalDay(current: Journal, date: string): Journal {
  const records = current.records.filter(record => record.date !== date)
  if (records.length === current.records.length) throw new Error('No se encontró el registro.')
  return { revision: current.revision + 1, records }
}

export async function saveJournal(profileId: string, revision: number, input: JournalDay,
  age: number, today: string, originalDate?: string) {
  return update(profileId, revision, prepareEdit(input, age, today, originalDate))
}

export async function removeJournal(profileId: string, revision: number, date: string) {
  return update(profileId, revision, current => deleteJournalDay(current, date))
}

export function journalTrends(records: Journal['records'], age: number, unit: WeightUnit, today: string) {
  if (!Number.isInteger(age) || age < 18 || age > 110 || !validDate(today)) return []
  const eligible = records.filter(row => row.adult === true && row.date <= today).sort(byDate)
  const trends: {
    metric: 'weight' | BodyPart
    period: 'week' | 'month' | 'last'
    change: NonNullable<ReturnType<typeof variation>>
  }[] = []
  for (const metric of ['weight', ...parts] as const) {
    const points: Point[] = eligible.flatMap(row => {
      const value = metric === 'weight' ? displayWeight(row, unit) : row.measures?.[metric]
      return value === undefined ? [] : [{ date: row.date, value }]
    })
    // Cada serie usa sus propias fechas. Un dato ausente nunca equivale a cero.
    const last = variation(points.at(-2), points.at(-1))
    if (!last) continue
    let comparedLast = false
    for (const period of ['week', 'month'] as const) {
      if (period === 'week' && metric !== 'weight') continue
      const from = start(today, period)
      const previous = start(shift(from, -1), period)
      const change = variation(
        points.filter(point => point.date >= previous && point.date < from).at(-1),
        points.filter(point => point.date >= from).at(-1),
      )
      if (!change) continue
      trends.push({ metric, period, change })
      if (change.from === last.from && change.to === last.to) comparedLast = true
    }
    if (!comparedLast) trends.push({ metric, period: 'last', change: last })
  }
  return trends
}
