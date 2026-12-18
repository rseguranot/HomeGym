import type { ISODate, Plan } from '../contracts'
import type { StoredWorkout } from '../contracts/workout'
import type { DemoSnapshot } from '../data/planner'
import type { Session } from '../training'
import { sessionSummary } from '../training/summary'
import { byDate, parts, positive, start, validDate } from './core'
import { displayWeight, type Journal, type JournalRecord } from './journal'
import type { BodyPart, WeightUnit } from './types'

export type TimelineItem = Readonly<{
  id: string
  date: ISODate
  kind: 'plan' | 'journal' | 'session'
  title: string
  detail: string
  workoutRef?: ISODate
}>

// Journal se guarda por clave de perfil. El adaptador debe conservar la clave de la lectura.
export type TimelineJournal = Journal & { readonly profileId: string }

const names: Record<BodyPart, string> = {
  waist: 'Cintura', abdomen: 'Abdomen', chest: 'Pecho', arms: 'Brazos', legs: 'Piernas',
}
const number = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2, useGrouping: false })
const amount = (value: number) => value < 0.01 ? 'menos de 0.01' : number.format(value)

function plansOf(snapshot: DemoSnapshot) {
  const weeks = new Map<ISODate, Plan>()
  for (const plan of [...(snapshot.history ?? []), snapshot.active]) {
    if (!plan || plan.profileId !== snapshot.profile.id || !validDate(plan.monday) ||
        start(plan.monday, 'week') !== plan.monday) continue
    const previous = weeks.get(plan.monday)
    if (plan === snapshot.active || !previous || plan.revision >= previous.revision)
      weeks.set(plan.monday, plan)
  }
  return [...weeks.values()].sort((a, b) => b.monday.localeCompare(a.monday))
}

function journalItems(journal: TimelineJournal, unit: WeightUnit): TimelineItem[] {
  const days = new Map<ISODate, JournalRecord>()
  for (const record of journal.records) {
    if ('profileId' in record && record.profileId !== journal.profileId) continue
    if (validDate(record.date)) days.set(record.date, record)
  }
  const rows: TimelineItem[] = []
  for (const [date, record] of days) {
    if (record.adult !== true) continue
    const weight = displayWeight(record, unit)
    const details = weight === undefined ? [] : ['Peso ' + amount(weight) + ' ' + unit]
    for (const part of parts) {
      const cm = record.measures?.[part]
      if (cm !== undefined && positive(cm)) details.push(names[part] + ' ' + amount(cm) + ' cm')
    }
    if (details.length) rows.push({
      id: 'journal:' + date, date, kind: 'journal', title: 'Peso y medidas', detail: details.join(' · '),
    })
  }
  return rows
}

function sessionItem(scheduledDate: ISODate, date: ISODate, complete: boolean, activeMs: number,
  reps?: number): TimelineItem {
  const seconds = Math.floor(activeMs / 1000)
  const minutes = Math.floor(seconds / 60)
  const duration = minutes ? minutes + ' min' + (seconds % 60 ? ' ' + seconds % 60 + ' s' : '') : seconds + ' s'
  return {
    id: 'session:' + scheduledDate, date, kind: 'session',
    title: complete ? 'Sesión completada' : 'Cierre anticipado',
    detail: duration + (reps === undefined ? '' : ' · ' + reps + (reps === 1 ? ' repetición' : ' repeticiones')),
  }
}

// La fecha original de la rutina sirve como referencia dentro del perfil, incluso tras reprogramar.
function workoutRef(profileId: string, workoutId: string): ISODate | undefined {
  const prefix = profileId + '-'
  const date = workoutId.slice(prefix.length, -2)
  return workoutId.startsWith(prefix) && workoutId.endsWith('-w') && validDate(date) ? date : undefined
}

function sessionItems(profileId: string, workouts: ReadonlyMap<string, ISODate>, sessions: readonly Session[],
  timeZone: string): TimelineItem[] {
  const latest = new Map<string, Session>()
  for (const session of sessions) {
    if (session.profileId !== profileId || !workouts.has(session.plan.workoutId)) continue
    const id = session.plan.workoutId
    const previous = latest.get(id)
    if (!previous || session.revision > previous.revision ||
        (session.revision === previous.revision && session.atMs > previous.atMs)) latest.set(id, session)
  }
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const rows: TimelineItem[] = []
  for (const [id, session] of latest) {
    if (session.mode.type !== 'finished') continue
    const result = sessionSummary(session)
    if (!result || !Number.isSafeInteger(result.startedAtMs) || result.startedAtMs < 0 ||
        !Number.isSafeInteger(result.endedAtMs) || result.endedAtMs < result.startedAtMs ||
        !Number.isFinite(new Date(result.endedAtMs).getTime()) ||
        !Number.isSafeInteger(result.activeMs) || result.activeMs < 0) continue
    const date = clock.format(result.endedAtMs)
    if (!validDate(date)) continue
    rows.push(sessionItem(workouts.get(id)!, date, result.complete, result.activeMs,
      result.plannedSets ? result.recordedReps : undefined))
  }
  return rows
}

/** La fecha del plan es su lunes. Cada entrenamiento usa la fecha real del cierre en la zona elegida. */
export function demoTimeline(snapshot: DemoSnapshot, journal?: TimelineJournal, sessions: readonly Session[] = [],
  unit: WeightUnit = 'lb', timeZone = 'America/Santo_Domingo'): readonly TimelineItem[] {
  const { id } = snapshot.profile
  if (!id.trim()) return []
  const workouts = new Map<string, ISODate>()
  const rows: TimelineItem[] = []
  for (const plan of plansOf(snapshot)) {
    const scheduled = new Set<ISODate>()
    let planned = 0
    for (const day of plan.days) {
      if (!validDate(day.date) || start(day.date, 'week') !== plan.monday) continue
      // Programar un descanso no borra una sesión que ya se cerró.
      const workout = day.workout ?? day.pausedWorkout
      if (!workout?.id || scheduled.has(day.date) || workouts.has(workout.id)) continue
      scheduled.add(day.date)
      workouts.set(workout.id, day.date)
      if (day.workout) planned++
    }
    rows.push({
      id: 'plan:' + plan.monday, date: plan.monday, kind: 'plan',
      title: plan === snapshot.active ? 'Plan actual' : 'Plan aceptado',
      detail: planned === 1 ? '1 sesión prevista' : planned + ' sesiones previstas',
    })
  }
  const age = snapshot.answers.age
  if (journal?.profileId === id && age !== undefined && Number.isInteger(age) && age >= 18 && age <= 110)
    rows.push(...journalItems(journal, unit))
  if (sessions.length) rows.push(...sessionItems(id, workouts, sessions, timeZone))
  return rows.sort((a, b) => byDate(b, a) || a.id.localeCompare(b.id))
}

/** El servidor ya calculó recordedReps con las correcciones, incluidos los ceros explícitos. */
export function accountTimeline(snapshot: DemoSnapshot, journal: TimelineJournal, workouts: readonly StoredWorkout[],
  unit: WeightUnit): readonly TimelineItem[] {
  const { id } = snapshot.profile
  if (!id.trim()) return []
  const rows = [...demoTimeline(snapshot, journal, [], unit)]
  const accepted = new Map<string, ISODate>()
  const dates = new Set<ISODate>()
  for (const plan of plansOf(snapshot)) {
    for (const day of plan.days) {
      const workout = day.workout ?? day.pausedWorkout
      if (!workout?.id.trim() || accepted.has(workout.id) || dates.has(day.date) ||
          !validDate(day.date) || start(day.date, 'week') !== plan.monday) continue
      accepted.set(workout.id, day.date)
      dates.add(day.date)
    }
  }
  const latest = new Map<string, StoredWorkout>()
  for (const workout of workouts) {
    const { profileId, workoutId, scheduledDate, startedAtMs, endedAtMs, activeMs, revision, recordedReps } = workout
    if (profileId !== id || !scheduledDate || accepted.get(workoutId) !== scheduledDate ||
        !Number.isSafeInteger(revision) || revision < 1 || typeof workout.complete !== 'boolean' ||
        !Number.isSafeInteger(startedAtMs) || startedAtMs < 0 || !Number.isSafeInteger(endedAtMs) ||
        !Number.isFinite(new Date(endedAtMs).getTime()) || !Number.isSafeInteger(activeMs) ||
        activeMs < 0 || activeMs > endedAtMs - startedAtMs ||
        !Number.isSafeInteger(recordedReps) || recordedReps < 0 || !Array.isArray(workout.sets)) continue
    const previous = latest.get(workoutId)
    if (!previous || revision > previous.revision ||
        (revision === previous.revision && endedAtMs > previous.endedAtMs)) latest.set(workoutId, workout)
  }
  const clock = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
  })
  for (const workout of latest.values()) {
    const date = clock.format(workout.endedAtMs)
    if (!validDate(date)) continue
    const reps = workout.sets.length || workout.recordedReps ? workout.recordedReps : undefined
    const reference = workoutRef(id, workout.workoutId)
    rows.push({ ...sessionItem(workout.scheduledDate, date, workout.complete, workout.activeMs, reps),
      ...(reference && { workoutRef: reference }) })
  }
  return rows.sort((a, b) => byDate(b, a) || a.id.localeCompare(b.id))
}

/** Añade el cierre local a la vista privada sin mezclar sus totales con los de la cuenta. */
export function timelineWithConflicts(profileId: string, entries: readonly TimelineItem[],
  sessions: readonly Session[]): readonly TimelineItem[] {
  const clock = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
  })
  const accepted = new Map(entries.flatMap(row => row.kind === 'session' && row.workoutRef
    ? [[row.workoutRef, row] as const] : []))
  const conflicts = new Map<string, TimelineItem>()
  for (const session of sessions) {
    if (session.profileId !== profileId || session.mode.type !== 'finished') continue
    const result = sessionSummary(session)
    if (!result || !result.workoutId || !Number.isSafeInteger(result.endedAtMs) ||
        !Number.isFinite(new Date(result.endedAtMs).getTime()) ||
        !Number.isSafeInteger(result.activeMs) || result.activeMs < 0) continue
    const date = clock.format(result.endedAtMs)
    if (!validDate(date)) continue
    const reps = result.plannedSets ? result.recordedReps : undefined
    const row = sessionItem(date, date, result.complete, result.activeMs, reps)
    const reference = workoutRef(profileId, result.workoutId)
    const remote = reference && accepted.get(reference)
    conflicts.set(result.workoutId, { ...row, id: 'local-conflict:' + result.workoutId,
      title: row.title + ' · Pendiente de revisión',
      detail: 'En este dispositivo: ' + row.detail + (remote ? ' · Aceptado en tu cuenta: ' + remote.title + ', ' + remote.detail : ''),
    })
  }
  if (!conflicts.size) return entries
  return [...entries, ...conflicts.values()].sort((a, b) => byDate(b, a) || a.id.localeCompare(b.id))
}
