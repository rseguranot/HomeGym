import type { ISODate, Plan } from '../contracts'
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
    const seconds = Math.floor(result.activeMs / 1000)
    const minutes = Math.floor(seconds / 60)
    const duration = minutes ? minutes + ' min' + (seconds % 60 ? ' ' + seconds % 60 + ' s' : '') : seconds + ' s'
    const reps = result.recordedReps
    rows.push({
      id: 'session:' + workouts.get(id), date, kind: 'session',
      title: result.complete ? 'Sesión completada' : 'Cierre anticipado',
      detail: duration + (result.plannedSets ? ' · ' + reps + (reps === 1 ? ' repetición' : ' repeticiones') : ''),
    })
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
