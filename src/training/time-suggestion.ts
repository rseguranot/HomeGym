import type { Workout } from '../contracts'
import type { Session } from './session'

const windowMs = 21 * 24 * 60 * 60 * 1000
type Closure = { revision: number; endedAtMs: number; shortOnTime: boolean }

/** Propone minutos para hoy sin aplicar el ajuste ni cambiar la duración habitual. */
export function shorterToday(
  profileId: string, workout: Workout, sessions: readonly Session[], nowMs: number,
): number | undefined {
  if (!profileId.trim() || !workout.id.trim() || !Number.isSafeInteger(nowMs) || nowMs < 0 ||
      !Number.isSafeInteger(workout.minutes) || workout.minutes < 10) return

  const closures = new Map<string, Closure>()
  for (const { profileId: owner, plan, mode, revision, startedAtMs } of sessions) {
    if (owner !== profileId || mode.type !== 'finished') continue
    const { workoutId } = plan
    const { endedAtMs, feedback } = mode
    if (!workoutId.trim() || workoutId === workout.id || !Number.isSafeInteger(endedAtMs) ||
        endedAtMs < 0 || endedAtMs < startedAtMs || endedAtMs > nowMs || endedAtMs < nowMs - windowMs) continue

    const previous = closures.get(workoutId)
    if (previous && (previous.revision > revision ||
        (previous.revision === revision && previous.endedAtMs >= endedAtMs))) continue
    closures.set(workoutId, { revision, endedAtMs, shortOnTime: feedback?.shortOnTime === true })
  }

  // Los cierres sin respuesta también ocupan su lugar entre los tres últimos.
  const recent = [...closures.values()].sort((a, b) => b.endedAtMs - a.endedAtMs).slice(0, 3)
  if (recent.filter(item => item.shortOnTime).length < 2) return
  return Math.min(15, Math.floor(workout.minutes / 2))
}
