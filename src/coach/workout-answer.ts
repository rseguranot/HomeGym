import { displayTime } from '../domain/display-time'
import type { Plan, TrainingBreak } from '../contracts'
import { pausedOn } from '../domain/breaks'
import type { WeeklyResult } from '../contracts/workout'
import { combinedWeek } from '../progress/local-week'
import type { Session } from '../training/session'
import { dateLabel, plain } from './plan-date'

export function dailyProgress(text: string) {
  const query = plain(text)
  return !/\bsemana\b/.test(query) && /\b(hoy|ayer|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.test(query)
}

export function workoutAnswer(plan: Plan, target: string, sessions: readonly Session[],
  synced: readonly WeeklyResult[], {
    brief = false, history = false, breaks = [],
  }: { brief?: boolean; history?: boolean; breaks?: readonly TrainingBreak[] } = {}) {
  const day = plan.days.find(d => d.date === target)
  const when = dateLabel(target)
  if (!history && (day?.pausedWorkout || pausedOn(breaks, target)))
    return 'El ' + when + ' tienes un descanso programado. Tu menú se mantiene.'
  if (!day) {
    const count = plan.days.filter(d => d.workout).length
    return 'El ' + when + ' queda fuera de tu semana activa. La semana del ' + plan.monday +
      ' tiene ' + count + (count === 1 ? ' sesión.' : ' sesiones.')
  }
  const workout = day.workout
  if (!workout) return 'El ' + when + ' es día de descanso. Tu menú se mantiene.'
  const { resultsByDate, rows } = combinedWeek(plan, sessions, synced)
  const saved = resultsByDate.get(target)
  const title = 'El ' + when + ' · ' + workout.title
  if (saved) {
    const seconds = Math.floor(saved.activeMs / 1000)
    return title + '. ' + (saved.complete ? 'Sesión completada' : 'Cierre anticipado') +
      ' · ' + saved.recordedReps + (saved.recordedReps === 1 ? ' repetición' : ' repeticiones') +
      ' · ' + Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s con descansos.'
  }
  const status = rows.find(row => row.date === target)?.status
  if (status === 'closing') return title + '. Falta guardar tu valoración en Entrenamiento.'
  if (status === 'active') return title + '. La sesión está abierta. Puedes revisarla en Entrenamiento.'
  if (history) return title + '. No hay un cierre registrado para esa fecha.'
  const schedule = title + ' a las ' + displayTime(workout.time) + ' (' + workout.minutes + ' min).'
  return brief ? schedule : schedule + ' Empiezas con ' + workout.exercises[0].toLowerCase() +
    '. En Inicio puedes elegir la fecha y en Entrenamiento ajustar la duración.'
}

export function restAnswer(plan: Plan, breaks: readonly TrainingBreak[] = []) {
  const free: string[] = []
  const scheduled: string[] = []
  for (const day of plan.days) {
    if (day.workout) continue
    const list = day.pausedWorkout || pausedOn(breaks, day.date) ? scheduled : free
    list.push(dateLabel(day.date))
  }
  const parts: string[] = []
  if (free.length) parts.push('Días libres de esta semana · ' + free.join(', ') + '.')
  if (scheduled.length) parts.push('Descansos programados esta semana · ' + scheduled.join(', ') + '.')
  if (!parts.length) parts.push('Tu plan tiene actividad todos los días.')
  parts.push('Para cambiarlo, elige la fecha en Inicio y toca Programar descanso o Editar descanso.')
  return parts.join(' ')
}
