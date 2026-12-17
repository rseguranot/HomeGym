import { shorterDuration, type Plan } from '../contracts'
import type { Session } from './session'

type Result = {
  revision: number
  atMs: number
  complete: boolean
  short: boolean
  hard: boolean
}

/** Solo cuentan las valoraciones de las rutinas activas de la semana. */
export function weeklyReview(
  plan: Plan, sessions: readonly Session[], minutes: number,
): { message: string; suggested?: number } {
  const scheduled = new Set(plan.days.flatMap(day => day.workout ? [day.workout.id] : []))
  if (!scheduled.size) return { message: 'Esta semana no tienes entrenamientos programados.' }

  const latest = new Map<string, Result>()
  for (const session of sessions) {
    const { profileId, mode, revision, atMs } = session
    const id = session.plan.workoutId
    if (profileId !== plan.profileId || mode.type !== 'finished' || !scheduled.has(id)) continue
    const previous = latest.get(id)
    if (previous && (previous.revision > revision ||
        (previous.revision === revision && previous.atMs >= atMs))) continue
    latest.set(id, {
      revision, atMs, complete: session.blockIndex === session.plan.blocks.length,
      short: mode.feedback?.shortOnTime === true, hard: mode.feedback?.difficulty === 'Muy difícil',
    })
  }
  if (!latest.size) return { message: 'Todavía no hay valoraciones de tus entrenamientos de esta semana.' }

  const results = [...latest.values()]
  const flagged = results.filter(item => item.short || item.hard)
  if (flagged.length >= 2) {
    const reason = !flagged.some(item => item.hard) ? 'te faltó tiempo'
      : !flagged.some(item => item.short) ? 'la rutina te resultó muy difícil'
      : 'te faltó tiempo o que la rutina te resultó muy difícil'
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
