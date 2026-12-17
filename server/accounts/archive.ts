import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { durations, type Answers, type Snapshot } from '../../src/contracts'
import { validateAnswers } from '../../src/domain/questionnaire'
import { shift, start, validDate } from '../../src/progress/core'
import { Denied, type Tx } from '../port'

// Una baja o exportación también toca membresía, invitaciones (hasta 32), fotos
// y otros datos. De las 100 claves de Store, el archivo usa como máximo 49.
// El tope por bloque deja el conjunto de copias en 2,25 MiB de JSON como máximo.
const maxPages = 48
const maxPerPage = 8
const maxPageBytes = 48 * 1024
const indexKey = (id: string) => 'weeks:' + id
const weekKey = (id: string, monday: string) => `week:${id}:${monday}`
const invalid = () => new Denied('No se pudo verificar la semana del perfil.', 409)

const profileIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const date = z.string().refine(validDate)
const monday = z.string().refine(value => validDate(value) && start(value, 'week') === value)
const text = z.string().refine(value => value.trim().length > 0)
const revision = z.int().nonnegative()
const workout = z.object({
  id: text, title: text, time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  gentle: z.literal(true).optional(),
  minutes: z.int().refine(value => durations.includes(value)), exercises: z.array(text).min(1),
})
const meal = z.object({ id: text, slot: text, title: text, ingredients: z.array(text).min(1) })

// Proyectar únicamente el estado aceptado. Los campos adicionales de la demo
// (incluido history), los borradores y los datos de cuenta no forman parte de la copia.
const accepted = z.object({
  profile: z.object({ id: profileIdSchema, email: text, name: text }),
  answers: z.custom<Answers>(value => {
    try {
      validateAnswers(value as Answers)
      return true
    } catch {
      return false
    }
  }),
  step: revision,
  revision,
  trainingBreaks: z.array(z.object({ from: date, through: date }).refine(row => row.from <= row.through)).optional(),
  active: z.object({
    profileId: profileIdSchema, monday, revision, reason: text,
    days: z.array(z.object({
      date, meals: z.array(meal).length(5), workout: workout.optional(), pausedWorkout: workout.optional(),
    })).length(7),
  }),
})

function workoutDate(profileId: string, workoutId: string) {
  if (typeof workoutId !== 'string' || !workoutId.startsWith(profileId + '-') || !workoutId.endsWith('-w')) return
  const origin = workoutId.slice(profileId.length + 1, -2)
  if (validDate(origin)) return origin
}

function copyWeek(value: unknown, profileId: string, expectedMonday?: string) {
  const parsed = accepted.safeParse(value)
  if (!parsed.success) throw invalid()
  const { active, profile, revision, answers } = parsed.data
  if (profile.id !== profileId || active.profileId !== profileId || active.revision > revision ||
      (expectedMonday !== undefined && active.monday !== expectedMonday)) throw invalid()

  // Una recuperación mueve la sesión dentro de la semana conservando su ID de origen.
  const expected = new Set(answers.days.map(day => shift(active.monday, day)))
  for (const [i, day] of active.days.entries()) {
    if (day.date !== shift(active.monday, i) || (day.workout && day.pausedWorkout) ||
        day.meals.some((item, slot) => item.id !== `${profileId}-${day.date}-m${slot}`)) throw invalid()
    const session = day.workout ?? day.pausedWorkout
    if (!session) continue
    const origin = workoutDate(profileId, session.id)
    if (!origin || origin > day.date || !expected.delete(origin)) throw invalid()
  }
  if (expected.size) throw invalid()
  const json = JSON.stringify(parsed.data)
  if (Buffer.byteLength(json) > maxPageBytes) throw new Denied('La semana supera el tamaño permitido en el piloto.', 409)
  // También independiza answers y omite propiedades undefined como el adaptador persistente.
  return JSON.parse(json) as Snapshot & { active: NonNullable<Snapshot['active']> }
}

// La primera fecha identifica la clave física, aunque llegue otra semana anterior.
const pageSchema = z.strictObject({
  mondays: z.array(monday).min(1).max(maxPerPage),
  bytes: z.int().positive().max(maxPageBytes).optional(),
})
type Page = z.infer<typeof pageSchema>
const indexSchema = z.union([
  z.strictObject({ profileId: profileIdSchema, version: z.literal(2), pages: z.array(pageSchema).max(maxPages) }),
  z.strictObject({ profileId: profileIdSchema, mondays: z.array(monday).max(maxPages) }),
])
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

async function readIndex(tx: Tx, profileId: string): Promise<Page[]> {
  if (!profileIdSchema.safeParse(profileId).success) throw invalid()
  const value = await tx.get<unknown>(indexKey(profileId))
  if (value === undefined) return []
  const parsed = indexSchema.safeParse(value)
  if (!parsed.success || parsed.data.profileId !== profileId) throw invalid()
  const pages = 'pages' in parsed.data ? parsed.data.pages :
    parsed.data.mondays.map(day => ({ mondays: [day] }))
  const dates = pages.flatMap(page => page.mondays)
  if (new Set(dates).size !== dates.length) throw invalid()
  return pages
}

async function readPage(tx: Tx, profileId: string, page: Page) {
  const raw = await tx.get<unknown>(weekKey(profileId, page.mondays[0]))
  const items = page.mondays.length === 1 ? [raw] : raw
  if (!Array.isArray(items) || items.length !== page.mondays.length) throw invalid()
  const weeks = items.map((item, i) => copyWeek(item, profileId, page.mondays[i]))
  const bytes = size(weeks.length === 1 ? weeks[0] : weeks)
  if (bytes > maxPageBytes || (page.bytes !== undefined && page.bytes !== bytes)) throw invalid()
  return weeks
}

/** El llamador aporta el estado del titular que resolvió en esta misma transacción. */
export async function archiveWeek(tx: Tx, snapshot: Snapshot): Promise<void> {
  const profileId = snapshot?.profile?.id
  const week = copyWeek(snapshot, profileId)
  const date = week.active.monday
  const pages = await readIndex(tx, profileId)
  const found = pages.find(page => page.mondays.includes(date))
  if (found) {
    const existing = await readPage(tx, profileId, found)
    if (isDeepStrictEqual(existing[found.mondays.indexOf(date)], week)) return
    throw new Denied('Ya se archivó una versión distinta de esa semana.', 409)
  }
  const key = weekKey(profileId, date)
  if (await tx.get(key) !== undefined) throw invalid()
  const bytes = size(week)
  const saveIndex = () => tx.put(indexKey(profileId), { profileId, version: 2, pages })
  // Aprovechar primero el último bloque. Las filas antiguas se agrupan al escribir,
  // sin migración masiva y sin separar la actualización del plan de su archivo.
  for (let i = pages.length - 1; i >= 0; i--) {
    const page = pages[i]
    if (page.mondays.length >= maxPerPage || (page.bytes ?? 0) + bytes > maxPageBytes) continue
    const existing = await readPage(tx, profileId, page)
    const block = [...existing, week]
    const total = size(block)
    if (total > maxPageBytes) continue
    tx.put(weekKey(profileId, page.mondays[0]), block)
    pages[i] = { mondays: [...page.mondays, date], bytes: total }
    saveIndex()
    return
  }
  if (pages.length >= maxPages)
    throw new Denied('No queda espacio en el archivo del piloto. Se conserva todo el historial.', 409)
  tx.put(key, week)
  pages.push({ mondays: [date], bytes })
  saveIndex()
}

export async function archivedWeek(tx: Tx, profileId: string, workoutId: string): Promise<Snapshot | undefined> {
  const origin = workoutDate(profileId, workoutId)
  if (!origin) return
  const date = start(origin, 'week')
  const page = (await readIndex(tx, profileId)).find(row => row.mondays.includes(date))
  if (!page) return
  const week = (await readPage(tx, profileId, page))[page.mondays.indexOf(date)]
  if (week.active.days.some(day => (day.workout ?? day.pausedWorkout)?.id === workoutId)) return week
}

async function loadArchive(tx: Tx, profileId: string) {
  const pages = await readIndex(tx, profileId)
  const blocks = await Promise.all(pages.map(page => readPage(tx, profileId, page)))
  return { pages, blocks }
}

export async function exportWeeks(tx: Tx, profileId: string): Promise<Snapshot[]> {
  const { blocks } = await loadArchive(tx, profileId)
  return blocks.flat().sort((a, b) => a.active.monday.localeCompare(b.active.monday))
}

export async function eraseWeeks(tx: Tx, profileId: string): Promise<void> {
  const { pages } = await loadArchive(tx, profileId)
  for (const page of pages) tx.remove(weekKey(profileId, page.mondays[0]))
  tx.remove(indexKey(profileId))
}
