import type { Action, Plan, Snapshot, TrainingBreak } from '../contracts'
import { validDate, shift } from '../progress/core'
import { PlannerError } from './questionnaire'

export function pausedOn(breaks: readonly TrainingBreak[] | undefined, date: string) {
  return !!breaks?.some(({ from, through }) => from <= date && date <= through)
}

export function workoutsToPause(state: Snapshot, action: Extract<Action, { type: 'trainingBreak' }>) {
  if (!action.paused) return []
  return state.active?.days.flatMap(day => day.workout && action.from <= day.date && day.date <= action.through
    ? [{ date: day.date, id: day.workout.id }] : []) ?? []
}

export function breakConflict(date: string) {
  const label = new Date(date + 'T00:00:00Z').toLocaleDateString('es-DO', {
    timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric',
  })
  return 'El entrenamiento del ' + label + ' ya tiene actividad. Elige otras fechas. Tu calendario sigue igual.'
}

// Intervalos inclusivos de fechas civiles. No se almacena el motivo de la ausencia.
function updateBreaks(previous: TrainingBreak[], change: Extract<Action, { type: 'trainingBreak' }>) {
  const { from, through, paused } = change
  if (!validDate(from) || !validDate(through) || through < from || typeof paused !== 'boolean') {
    throw new PlannerError('Revisa las fechas. El fin debe ser igual o posterior al inicio.')
  }
  if (!paused) {
    return previous.flatMap(item => {
      if (item.through < from || item.from > through) return [item]
      const rest: TrainingBreak[] = []
      if (item.from < from) rest.push({ from: item.from, through: shift(from, -1) })
      if (item.through > through) rest.push({ from: shift(through, 1), through: item.through })
      return rest
    })
  }
  const result: TrainingBreak[] = []
  for (const item of [...previous, { from, through }].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = result.at(-1)
    if (!last || (item.from > last.through && item.from !== shift(last.through, 1))) {
      result.push({ ...item })
    } else if (item.through > last.through) last.through = item.through
  }
  return result
}

// Se conserva la revisión aceptada para no desvincular porciones ni registros del diario.
export function withBreaks(plan: Plan, breaks: TrainingBreak[] = []): Plan {
  const days = plan.days.map(day => {
    const paused = pausedOn(breaks, day.date)
    if (paused && day.workout) {
      const { workout, ...rest } = day
      return { ...rest, pausedWorkout: workout }
    }
    if (!paused && day.pausedWorkout) {
      const { pausedWorkout, ...rest } = day
      return { ...rest, workout: pausedWorkout }
    }
    return day
  })
  return days.some((day, i) => day !== plan.days[i]) ? { ...plan, days } : plan
}

export function changeBreak(state: Snapshot, change: Extract<Action, { type: 'trainingBreak' }>): Snapshot {
  if (!state.active || state.active.profileId !== state.profile.id)
    throw new PlannerError('Primero acepta tu semana para programar un descanso.')
  const previous = state.trainingBreaks ?? []
  const trainingBreaks = updateBreaks(previous, change)
  if (previous.length === trainingBreaks.length && trainingBreaks.every((item, index) =>
    item.from === previous[index].from && item.through === previous[index].through)) return state
  return { ...state, revision: state.revision + 1, trainingBreaks, active: withBreaks(state.active, trainingBreaks) }
}
