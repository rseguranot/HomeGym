import type { ISODate } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import { access, belongs, byDate, completed, positive, shift, start, totalMinutes, validDate } from './core'
import type { Medal, MedalCategory, ProgressData, Scheduled, Scope, TrainingData } from './types'

/** Guardar la agenda al aceptar o reprogramar el plan. Nunca contar el borrador. */
export function plannedSessions(view: AccountView): readonly Scheduled[] {
  const plan = view.snapshot?.active
  if (!plan) return []
  const { self } = access(view, plan.monday)
  if (plan.profileId !== self.profileId) throw new Error('El plan no pertenece al perfil activo.')
  return plan.days.flatMap(({ date, workout }) => workout
    ? [{ ...self, date, workoutId: workout.id }]
    : [])
}

const weekly = ['activity', 'consistency', 'improvement', 'goals'] as const

function closingCategories(date: ISODate): MedalCategory[] {
  const tomorrow = shift(date, 1)
  const categories: MedalCategory[] = []
  if (tomorrow === start(tomorrow, 'week')) categories.push(...weekly)
  if (tomorrow === start(tomorrow, 'month')) categories.push('personOfMonth')
  return categories
}

function scores(data: TrainingData, scope: Scope, date: ISODate) {
  const monday = start(date, 'week')
  const lastMonday = shift(monday, -7)
  const first = start(date, 'month')
  const all = completed(data, scope, date)
  const thisWeek = all.filter(session => session.date >= monday)
  const previous = all.filter(session => session.date >= lastMonday && session.date < monday)
  const plan = new Map<string, ISODate>()
  for (const row of data.scheduled ?? []) {
    if (belongs(row, scope) && row.workoutId && validDate(row.date)) plan.set(row.workoutId, row.date)
  }
  const onSchedule = thisWeek.filter(session => plan.get(session.workoutId) === session.date)
  const monthly = new Set([...plan].filter(([, day]) => day >= first && day <= date).map(([id]) => id))
  const fulfilled = all.filter(session => session.date >= first && monthly.has(session.workoutId))
  const goal = data.goals?.find(row => belongs(row, scope) && row.monday === monday)
  const minutes = totalMinutes(thisWeek)
  const sessionsMet = goal?.sessions !== undefined && Number.isSafeInteger(goal.sessions)
    && goal.sessions > 0 && thisWeek.length >= goal.sessions
  const minutesMet = goal?.minutes !== undefined && positive(goal.minutes)
    && minutes !== null && minutes >= goal.minutes

  return {
    activity: thisWeek.length,
    consistency: new Set(onSchedule.map(session => session.date)).size,
    // Sin referencia registrada no se presupone que la semana anterior hizo cero.
    improvement: previous.length ? thisWeek.length - previous.length : null,
    goals: Number(sessionsMet) + Number(minutesMet),
    personOfMonth: monthly.size ? fulfilled.length / monthly.size : null,
  }
}

/** Propuesta de cierre. El servidor reemplaza el lote de esta familia y fecha
 * al recalcular. Comparar fracciones sin redondear y compartir empates positivos.
 * Las sesiones extra cuentan para actividad, nunca inflan el porcentaje del plan. */
export function calculateMedals(view: AccountView, data: TrainingData, date: ISODate): readonly Medal[] {
  const { family } = access(view, date)
  const categories = closingCategories(date)
  if (!categories.length) return []
  const results = family.members.map(({ id }) => {
    const scope = { profileId: id, familyId: family.id }
    return { ...scope, scores: scores(data, scope, date) }
  })
  return categories.flatMap(category => {
    const best = Math.max(0, ...results.map(row => row.scores[category] ?? 0))
    if (!best) return []
    return results.filter(row => row.scores[category] === best)
      .map(({ profileId, familyId }) => ({ familyId, profileId, date, category }))
  })
}

// Conservar los cierres históricos aunque cambie la composición de la familia.
export function medalsOf(data: ProgressData, scope: Scope, today: ISODate) {
  const unique = new Map<string, Medal>()
  for (const row of data.medals ?? []) {
    if (!belongs(row, scope) || !validDate(row.date) || row.date > today ||
        !closingCategories(row.date).includes(row.category)) continue
    unique.set(row.date + row.category, { ...scope, date: row.date, category: row.category })
  }
  return [...unique.values()].sort(byDate)
}

export function medalCase(view: AccountView, data: ProgressData, today: ISODate): readonly Medal[] {
  return medalsOf(data, access(view, today).self, today)
}
