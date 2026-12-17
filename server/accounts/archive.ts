import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { durations, type Answers, type Snapshot } from '../../src/contracts'
import { validateAnswers } from '../../src/domain/questionnaire'
import { shift, start, validDate } from '../../src/progress/core'
import { Denied, type Tx } from '../port'

// Una baja o exportación también toca membresía, invitaciones (hasta 32), fotos
// y otros datos. De las 100 claves de Store, el archivo usa como máximo 49.
// El tope por semana deja el conjunto de copias en 2,25 MiB de JSON como máximo.
const maxWeeks = 48
const maxWeekBytes = 48 * 1024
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
  if (Buffer.byteLength(json) > maxWeekBytes) throw new Denied('La semana supera el tamaño permitido en el piloto.', 409)
  // También independiza answers y omite propiedades undefined como el adaptador persistente.
  return JSON.parse(json) as Snapshot & { active: NonNullable<Snapshot['active']> }
}

const indexSchema = z.object({ profileId: profileIdSchema, mondays: z.array(monday).max(maxWeeks) })

async function readIndex(tx: Tx, profileId: string) {
  if (!profileIdSchema.safeParse(profileId).success) throw invalid()
  const value = await tx.get<unknown>(indexKey(profileId))
  if (value === undefined) return []
  const parsed = indexSchema.safeParse(value)
  if (!parsed.success || parsed.data.profileId !== profileId) throw invalid()
  const { mondays } = parsed.data
  if (new Set(mondays).size !== mondays.length) throw invalid()
  return mondays.sort()
}

/** El llamador aporta el estado del titular que resolvió en esta misma transacción. */
export async function archiveWeek(tx: Tx, snapshot: Snapshot): Promise<void> {
  const profileId = snapshot?.profile?.id
  const week = copyWeek(snapshot, profileId)
  const monday = week.active.monday
  const mondays = await readIndex(tx, profileId)
  const key = weekKey(profileId, monday)
  const previous = await tx.get<unknown>(key)
  if (mondays.includes(monday)) {
    if (isDeepStrictEqual(copyWeek(previous, profileId, monday), week)) return
    throw new Denied('Ya se archivó una versión distinta de esa semana.', 409)
  }
  if (previous !== undefined) throw invalid()
  if (mondays.length >= maxWeeks) {
    throw new Denied(`El archivo del piloto llegó a ${maxWeeks} semanas. Se conserva todo el historial.`, 409)
  }
  tx.put(key, week)
  tx.put(indexKey(profileId), { profileId, mondays: [...mondays, monday].sort() })
}

export async function archivedWeek(tx: Tx, profileId: string, workoutId: string): Promise<Snapshot | undefined> {
  const origin = workoutDate(profileId, workoutId)
  if (!origin) return
  const monday = start(origin, 'week')
  if (!(await readIndex(tx, profileId)).includes(monday)) return
  const week = copyWeek(await tx.get(weekKey(profileId, monday)), profileId, monday)
  if (week.active.days.some(day => (day.workout ?? day.pausedWorkout)?.id === workoutId)) return week
}

export async function exportWeeks(tx: Tx, profileId: string): Promise<Snapshot[]> {
  const mondays = await readIndex(tx, profileId)
  return Promise.all(mondays.map(async monday =>
    copyWeek(await tx.get(weekKey(profileId, monday)), profileId, monday)))
}

export async function eraseWeeks(tx: Tx, profileId: string): Promise<void> {
  const weeks = await exportWeeks(tx, profileId)
  for (const week of weeks) tx.remove(weekKey(profileId, week.active!.monday))
  tx.remove(indexKey(profileId))
}
