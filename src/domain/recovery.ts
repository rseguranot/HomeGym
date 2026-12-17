import type { Day, Snapshot, Workout } from '../contracts'
import { shift, start, validDate } from '../progress/core'
import { guides } from '../training/library'
import { pausedOn } from './breaks'
import { PlannerError, validateTime } from './questionnaire'

export type Recovery = {
  type: 'recoverWorkout'
  workoutId: string
  from: string
  to: string
  time: string
}

function week({ active, profile, revision, trainingBreaks }: Snapshot) {
  if (!active || typeof profile.id !== 'string' || !profile.id.trim() || active.profileId !== profile.id ||
      !Number.isSafeInteger(revision) || revision < 0 || !Number.isSafeInteger(active.revision) ||
      active.revision < 0 || active.revision > revision) return
  const days = new Map<string, Day>()
  const ids = new Set<string>()
  for (const day of active.days) {
    if (!validDate(day.date) || start(day.date, 'week') !== active.monday || days.has(day.date)) return
    if (day.workout && day.pausedWorkout) return
    const workout = day.workout ?? day.pausedWorkout
    if (workout) {
      if (typeof workout.id !== 'string' || !workout.id.trim() || ids.has(workout.id)) return
      ids.add(workout.id)
    }
    days.set(day.date, day)
  }
  return { active, days, trainingBreaks }
}

function localDay(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function usesFloor(workout?: Workout) {
  return workout?.exercises.some(name => guides[name]?.floor)
}

function suggest({ active, days, trainingBreaks }: NonNullable<ReturnType<typeof week>>,
  from: string, now: Date): Recovery | undefined {
  const workout = days.get(from)?.workout
  if (!workout || pausedOn(trainingBreaks, from) || !Number.isFinite(now.getTime())) return
  const today = localDay(now)
  if (from >= today || start(today, 'week') !== active.monday) return
  const { id: workoutId, time } = workout
  try { validateTime(time) } catch { return }

  // La fecha de origen queda libre. Un descanso vecino podría reanudarse.
  function floorOn(date: string) {
    const day = days.get(date)
    return date !== from && usesFloor(day?.workout ?? day?.pausedWorkout)
  }
  const floor = usesFloor(workout)
  for (let index = 0; index < 7; index++) {
    const to = shift(active.monday, index)
    const day = days.get(to)
    if (to < today || !day || day.workout || day.pausedWorkout || pausedOn(trainingBreaks, to)) continue
    const at = new Date(to + 'T' + time + ':00')
    // Descartar también horas inexistentes que el reloj local normaliza al adelantar la hora.
    if (at <= now || localDay(at) !== to || at.toTimeString().slice(0, 5) !== time) continue
    if (floor && (floorOn(shift(to, -1)) || floorOn(shift(to, 1)))) continue
    return { type: 'recoverWorkout', workoutId, from, to, time }
  }
}

/** La existencia de actividad previa se comprueba en el adaptador de almacenamiento. */
export function recovery(snapshot: Snapshot, from: string, now: Date): Recovery | undefined {
  const current = week(snapshot)
  return current && suggest(current, from, now)
}

export function recover(snapshot: Snapshot, expected: number, action: Recovery, now: Date): Snapshot {
  const current = week(snapshot)
  if (!current) throw new PlannerError('Revisa el plan activo de tu perfil.')
  const { active, days } = current
  const { from, to, workoutId, time } = action
  const source = days.get(from)
  const target = days.get(to)
  if (action.type !== 'recoverWorkout' || !source || !target || from >= to ||
      !Number.isFinite(now.getTime()) || from >= localDay(now)) {
    throw new PlannerError('La sesión y las fechas deben pertenecer a tu semana activa.')
  }

  // Una respuesta perdida se puede repetir aunque ya haya pasado la hora acordada.
  if (expected >= 0 && (expected === snapshot.revision - 1 || expected === snapshot.revision) &&
      !source.workout && !source.pausedWorkout && target.workout && target.workout.id === workoutId &&
      target.workout.time === time) return snapshot
  if (expected !== snapshot.revision || !Number.isSafeInteger(expected + 1)) {
    throw new PlannerError('La información cambió en otra pestaña. Recarga para revisar la última versión.')
  }
  const proposal = suggest(current, from, now)
  if (!proposal || proposal.workoutId !== workoutId || proposal.to !== to || proposal.time !== time) {
    throw new PlannerError('Esta propuesta ya no está disponible. Revisa tu calendario.')
  }
  const { workout, ...vacant } = source
  const moved = active.days.map(day => day === source ? vacant : day === target ? { ...day, workout } : day)
  return { ...snapshot, revision: expected + 1, active: { ...active, days: moved } }
}
