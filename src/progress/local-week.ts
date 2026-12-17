import type { Plan } from '../contracts'
import { sessionSummary, type Session, type SessionSummary } from '../training'

function weeklyFeedback(planned: number, completed: number, results: readonly SessionSummary[]) {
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

/** El historial puede incluir rutinas en descanso. Solo las activas cuentan para esta semana. */
export function localWeek(plan: Plan, sessions: readonly Session[]) {
  const scheduled = new Set(plan.days.flatMap(day => day.workout ? [day.workout.id] : []))
  const latest = new Map<string, Session>()
  for (const session of sessions) {
    const id = session.plan.workoutId
    if (session.profileId !== plan.profileId || !scheduled.has(id)) continue
    const previous = latest.get(id)
    if (!previous || session.revision > previous.revision ||
        (session.revision === previous.revision && session.atMs > previous.atMs)) {
      latest.set(id, session)
    }
  }

  const results: SessionSummary[] = []
  let completed = 0, reps = 0, activeMs = 0
  for (const session of latest.values()) {
    if (session.mode.type !== 'finished') continue
    const summary = sessionSummary(session)
    if (!summary) continue
    results.push(summary)
    if (summary.complete) completed++
    reps += summary.recordedReps
    activeMs += summary.activeMs
  }
  const planned = scheduled.size
  return {
    planned, completed, partial: results.length - completed, remaining: planned - completed,
    reps, activeMs, percent: planned ? Math.round(100 * completed / planned) : null,
    feedback: weeklyFeedback(planned, completed, results),
  }
}
