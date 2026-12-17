import type { AccountView } from '../contracts/accounts'
import { plannedSessions, type Activity, type Scope } from '../progress'
import { sessionSummary, type Session } from '../training'

// El ámbito lo asigna el servidor al iniciar la sesión. Nunca confiar en el cuerpo de una petición.
export type OwnedSession = Scope & { readonly session: Session }

/** Cierre personal de la semana aceptada. Solo se publica "activity" hacia Progreso. */
export function weeklyTraining(view: AccountView, source: readonly OwnedSession[], timeZone: string, nowMs: number) {
  if (!view.snapshot?.active || !Number.isSafeInteger(nowMs)) throw new Error('Falta la semana activa o una fecha válida.')
  const scheduled = plannedSessions(view)
  const days = new Set(view.snapshot.active.days.map(day => day.date))
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const latest = new Map<string, Session>()
  for (const { session, profileId, familyId } of source) {
    const id = session.plan.workoutId
    if (session.profileId !== profileId || !scheduled.some(row =>
      row.profileId === profileId && row.familyId === familyId && row.workoutId === id)) continue
    const saved = latest.get(id)
    if (session.atMs <= nowMs && (!saved || saved.revision < session.revision)) latest.set(id, session)
  }
  const activity: Activity[] = []
  let reps = 0, coached = 0
  for (const row of scheduled) {
    const session = latest.get(row.workoutId)
    if (!session || session.mode.type !== 'finished') continue
    const summary = sessionSummary(session)
    if (!summary || summary.endedAtMs < summary.startedAtMs || summary.endedAtMs > nowMs) continue
    const date = clock.format(summary.endedAtMs)
    if (!days.has(date)) continue
    activity.push({ ...row, date, complete: summary.complete, activeMs: summary.activeMs, title: session.plan.title })
    reps += summary.recordedReps
    coached += summary.coachedReps
  }
  const completed = activity.filter(item => item.complete).length
  return {
    scheduled, activity,
    personal: {
      planned: scheduled.length, completed, partial: activity.length - completed,
      remaining: scheduled.length - completed, reps, coached,
    },
  }
}
