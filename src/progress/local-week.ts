import type { Plan } from '../contracts'
import type { WeeklyResult } from '../contracts/workout'
import { sessionSummary, type Session } from '../training'
import { byDate, start, validDate } from './core'

type WeekRow = {
  date: string
  status: 'finished' | 'closing' | 'active'
  complete?: boolean
  recordedReps?: number
}
type DayResult = Pick<WeeklyResult, 'complete' | 'recordedReps' | 'activeMs'>
type Result = DayResult & {
  feedback: WeeklyResult['feedback'] | null
}
type Slot = { date: string; planned: boolean }

function weeklyFeedback(planned: number, completed: number, results: readonly Result[]) {
  if (!planned) return 'Esta semana no tienes entrenamientos programados.'
  if (!results.length) return 'Al guardar tu primera valoración de la semana, verás aquí tu avance.'

  // Usar solo respuestas explícitas. Un cierre anticipado no explica por qué se detuvo la sesión.
  const short = results.some(item => !item.complete && item.feedback?.shortOnTime === true)
  const hard = results.some(item => item.feedback?.difficulty === 'Muy difícil')
  if (short && hard) return 'Para la próxima sesión, puedes probar una rutina más corta y de menor dificultad.'
  if (short) return 'Si vuelves a tener poco tiempo, elige menos minutos antes de empezar.'
  if (hard) return 'Una rutina te resultó muy difícil. Puedes pedir una opción más suave para la próxima sesión.'
  if (completed === planned) return '¡Buen trabajo! Completaste todas las rutinas de la semana.'
  if (completed > 1) return '¡Qué buena constancia! Revisa cuándo te toca la próxima rutina.'
  if (completed === 1) return 'Ya completaste tu primera rutina de la semana. Sigue a tu ritmo.'
  return 'Guardaste parte de tu entrenamiento. Puedes revisar lo que te falta en el calendario.'
}

function calendar(plan: Plan) {
  const slots = new Map<string, Slot>()
  if (!plan.profileId.trim() || !validDate(plan.monday)) return slots
  for (const { date, workout, pausedWorkout } of plan.days) {
    const id = (workout ?? pausedWorkout)?.id
    if (!id?.trim() || (workout && pausedWorkout) || !validDate(date) || start(date, 'week') !== plan.monday) continue
    // Una copia idéntica cuenta una vez. Una fecha o rutina con asignaciones distintas es ambigua.
    if (plan.days.some(other => other.date === date
      ? other.workout?.id !== workout?.id || other.pausedWorkout?.id !== pausedWorkout?.id
      : other.workout?.id === id || other.pausedWorkout?.id === id)) continue
    slots.set(id, { date, planned: !!workout })
  }
  return slots
}

function validResult(result: WeeklyResult) {
  const { revision, endedAtMs, activeMs, recordedReps, complete, feedback } = result
  return Number.isSafeInteger(revision) && revision > 0 && typeof complete === 'boolean' &&
    Number.isSafeInteger(endedAtMs) && endedAtMs >= 0 && Number.isFinite(new Date(endedAtMs).getTime()) &&
    Number.isSafeInteger(activeMs) && activeMs >= 0 && Number.isSafeInteger(recordedReps) && recordedReps >= 0 &&
    !!feedback && ['Fácil', 'Adecuada', 'Muy difícil'].includes(feedback.difficulty) &&
    (feedback.shortOnTime === undefined || typeof feedback.shortOnTime === 'boolean')
}

/** Los descansos conservan el historial local. Solo las rutinas activas aportan a la meta y los totales. */
export function combinedWeek(plan: Plan, sessions: readonly Session[], synced: readonly WeeklyResult[]) {
  const slots = calendar(plan)
  const latest = new Map<string, Session>()
  for (const session of sessions) {
    const id = session.plan.workoutId
    if (session.profileId !== plan.profileId || !slots.has(id) ||
        !Number.isSafeInteger(session.revision) || session.revision < 0 ||
        !Number.isSafeInteger(session.atMs) || session.atMs < 0) continue
    const previous = latest.get(id)
    if (!previous || session.revision > previous.revision ||
        (session.revision === previous.revision && session.atMs > previous.atMs)) {
      latest.set(id, session)
    }
  }

  // Las revisiones de dispositivos distintos no son comparables. El servidor confirma el cierre definitivo.
  const confirmed = new Map<string, WeeklyResult>()
  for (const result of synced) {
    const { profileId, workoutId, scheduledDate, revision, endedAtMs } = result
    const slot = slots.get(workoutId)
    if (profileId !== plan.profileId || !slot?.planned || scheduledDate !== slot.date || !validResult(result)) continue
    const previous = confirmed.get(workoutId)
    if (!previous || revision > previous.revision ||
        (revision === previous.revision && endedAtMs > previous.endedAtMs)) confirmed.set(workoutId, result)
  }

  const rows: WeekRow[] = []
  const results: Result[] = []
  const daily = new Map<string, DayResult>()
  let planned = 0, completed = 0, reps = 0, activeMs = 0
  for (const [id, slot] of slots) {
    if (slot.planned) planned++
    const session = latest.get(id)
    const result = confirmed.get(id) ?? (session?.mode.type === 'finished' ? sessionSummary(session) : null)
    if (!result) {
      if (session) rows.push({ date: slot.date, status: session.mode.type === 'closing' ? 'closing' : 'active' })
      continue
    }
    rows.push({ date: slot.date, status: 'finished', complete: result.complete, recordedReps: result.recordedReps })
    if (!slot.planned) continue
    daily.set(slot.date, { complete: result.complete, recordedReps: result.recordedReps, activeMs: result.activeMs })
    results.push(result)
    if (result.complete) completed++
    reps += result.recordedReps
    activeMs += result.activeMs
  }
  const summary = {
    planned, completed, partial: results.length - completed, remaining: planned - completed,
    reps, activeMs, percent: planned ? Math.round(100 * completed / planned) : null,
    feedback: weeklyFeedback(planned, completed, results),
  }
  const resultsByDate: ReadonlyMap<string, DayResult> = daily
  return { summary, rows: rows.sort(byDate), resultsByDate }
}

export function localWeek(plan: Plan, sessions: readonly Session[]) {
  return combinedWeek(plan, sessions, []).summary
}
