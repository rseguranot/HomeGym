import type { Session } from './session'

/** El cierre anticipado conserva tanto lo guiado como lo corregido, incluso si fue cero. */
export function sessionSummary(session: Session) {
  const { mode, plan, sets } = session
  if (mode.type !== 'closing' && mode.type !== 'finished') return null
  const feedback = mode.type === 'finished' ? mode.feedback : null
  const complete = session.blockIndex === plan.blocks.length
  let suggestion: 'shorter' | 'easier' | null = null
  if (!complete && feedback?.shortOnTime === true && feedback.difficulty === 'Adecuada') suggestion = 'shorter'
  if (!complete && feedback?.shortOnTime === false && feedback.difficulty === 'Muy difícil') suggestion = 'easier'
  return {
    profileId: session.profileId, workoutId: plan.workoutId, revision: session.revision,
    coach: plan.coach, goal: plan.goal, originalMinutes: plan.originalMinutes, minutes: plan.minutes,
    startedAtMs: session.startedAtMs, endedAtMs: mode.endedAtMs, activeMs: session.activeMs,
    complete, plannedSets: plan.blocks.filter(block => block.kind === 'work').length,
    completedSets: sets.filter(set => set.coached === set.target).length,
    targetReps: plan.blocks.reduce((total, block) => total + (block.kind === 'work' ? block.target : 0), 0),
    coachedReps: sets.reduce((total, set) => total + set.coached, 0),
    recordedReps: sets.reduce((total, set) => total + (set.corrected ?? set.coached), 0),
    sets, feedback, suggestion,
  } as const
}

export type SessionSummary = NonNullable<ReturnType<typeof sessionSummary>>

/** Una fila por perfil y Workout de E1. Reenviar el estado completo, nunca sumar deltas. */
export function upsertSession(records: readonly Session[], incoming: Session): readonly Session[] {
  const index = records.findIndex(item =>
    item.profileId === incoming.profileId && item.plan.workoutId === incoming.plan.workoutId)
  if (index < 0) return [...records, incoming]
  const saved = records[index]
  if (saved.revision >= incoming.revision || saved.mode.type === 'finished') return records
  return records.map((item, i) => i === index ? incoming : item)
}
