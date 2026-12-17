import { shorterDuration, type Plan } from '../contracts'
import type { WeeklyFeedback } from '../contracts/workout'
import { start, validDate } from '../progress/core'
import type { Session } from './session'

type Result = {
  revision: number
  atMs: number
  complete: boolean
  short: boolean
  hard: boolean
}

function keepLatest(rows: Map<string, Result>, id: string, next: Result) {
  const previous = rows.get(id)
  if (!previous || next.revision > previous.revision ||
      (next.revision === previous.revision && next.atMs > previous.atMs)) rows.set(id, next)
}

/** Solo cuentan las valoraciones de las rutinas activas de la semana. */
export function weeklyReview(
  plan: Plan, sessions: readonly Session[], minutes: number, synced: readonly WeeklyFeedback[] = [],
): { message: string; suggested?: number; gentle?: true } {
  if (!plan.profileId.trim()) return { message: 'No se pudo verificar el perfil de esta semana.' }
  // Una rutina recuperada mantiene su identificador aunque cambie de fecha.
  const scheduled = new Map<string, string>()
  for (const { date, workout } of plan.days) {
    if (!workout?.id.trim() || !validDate(date) || start(date, 'week') !== plan.monday) continue
    if (plan.days.filter(day => day.date === date || day.workout?.id === workout.id).length !== 1) continue
    scheduled.set(workout.id, date)
  }
  if (!scheduled.size) return { message: 'Esta semana no tienes entrenamientos programados.' }

  const latest = new Map<string, Result>()
  for (const session of sessions) {
    const { profileId, mode, revision, atMs } = session
    const id = session.plan.workoutId
    if (profileId !== plan.profileId || mode.type !== 'finished' || !scheduled.has(id)) continue
    keepLatest(latest, id, {
      revision, atMs, complete: session.blockIndex === session.plan.blocks.length,
      short: mode.feedback?.shortOnTime === true, hard: mode.feedback?.difficulty === 'Muy difícil',
    })
  }

  // Las revisiones de dispositivos distintos no son comparables. El cierre confirmado prevalece.
  const confirmed = new Map<string, Result>()
  for (const { profileId, workoutId, scheduledDate, revision, endedAtMs, complete, feedback } of synced) {
    if (profileId !== plan.profileId || !scheduledDate || scheduled.get(workoutId) !== scheduledDate ||
        !Number.isSafeInteger(revision) || revision < 1 || typeof complete !== 'boolean' ||
        !Number.isSafeInteger(endedAtMs) || endedAtMs < 0 || !Number.isFinite(new Date(endedAtMs).getTime()) ||
        !feedback || !['Fácil', 'Adecuada', 'Muy difícil'].includes(feedback.difficulty) ||
        (feedback.shortOnTime !== undefined && typeof feedback.shortOnTime !== 'boolean')) continue
    keepLatest(confirmed, workoutId, {
      revision, atMs: endedAtMs, complete,
      short: feedback.shortOnTime === true, hard: feedback.difficulty === 'Muy difícil',
    })
  }
  for (const [id, result] of confirmed) latest.set(id, result)
  if (!latest.size) return { message: 'Todavía no hay valoraciones de tus entrenamientos de esta semana.' }

  const results = [...latest.values()]
  const flagged = results.filter(item => item.short || item.hard)
  if (flagged.length >= 2) {
    if (!flagged.some(item => item.short)) {
      return {
        gentle: true,
        message: `En ${flagged.length} sesiones indicaste que la rutina te resultó muy difícil. ` +
          '¿Probamos la próxima semana con más descanso entre ejercicios y la misma duración por sesión?',
      }
    }
    const reason = flagged.some(item => item.hard)
      ? 'te faltó tiempo o que la rutina te resultó muy difícil' : 'te faltó tiempo'
    const message = `En ${flagged.length} sesiones indicaste que ${reason}.`
    const suggested = shorterDuration(minutes)
    if (suggested === undefined) return { message }
    return { message: `${message} ¿Probamos sesiones de ${suggested} minutos la próxima semana?`, suggested }
  }

  const complete = results.filter(item => item.complete).length
  if (complete === scheduled.size) {
    const goal = complete === 1 ? 'la sesión prevista' : `las ${complete} sesiones previstas`
    return { message: `¡Completaste ${goal} esta semana!` }
  }
  const partial = results.length - complete
  const progress: string[] = []
  if (complete) progress.push(`Completaste ${complete} de las ${scheduled.size} sesiones previstas esta semana.`)
  if (partial) progress.push(partial === 1 ? 'Registraste una sesión parcial.' : `Registraste ${partial} sesiones parciales.`)
  return { message: progress.join(' ') }
}
