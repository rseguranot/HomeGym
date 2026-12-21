import { useEffect, useState } from 'react'
import type { Plan } from '../contracts'
import type { FoodState } from '../integration/food'
import { weeklyFood } from '../integration/food-week'
import { watchWorkoutReceipts } from '../integration/sync'
import { localWeek } from '../progress/local-week'
import { trainingStore, type Session } from '../training'

import type { WeeklyResult } from '../contracts/workout'
import type { AccountCommand, AccountResult } from '../contracts/accounts'
import { onPageResume } from './page-resume'

export type Remote = (command: AccountCommand, signal?: AbortSignal) => Promise<AccountResult>

export async function fetchWeeklyResults(current: Plan, remote: Remote,
  reservation?: Extract<AccountCommand, { type: 'reserveWorkout' }>, signal?: AbortSignal) {
  const command = reservation ?? { type: 'weeklyFeedback' as const }
  const { view, weeklyFeedback, workoutReserved } = await (signal ? remote(command, signal) : remote(command))
  const saved = view.snapshot
  if (view.status !== 'active' || saved?.profile.id !== current.profileId ||
      saved.active?.profileId !== current.profileId || saved.active.monday !== current.monday ||
      saved.active.revision !== current.revision || !Array.isArray(weeklyFeedback))
    throw new Error('El calendario cambió. Recarga para ver la sesión actual.')
  if (reservation && workoutReserved !== true && !weeklyFeedback.some(row =>
    row.profileId === current.profileId && row.workoutId === reservation.workoutId &&
    current.days.some(day => day.date === row.scheduledDate && day.workout?.id === row.workoutId)))
    throw new Error('El calendario cambió. Recarga para ver la sesión actual.')
  return weeklyFeedback
}

export function useWeeklyFeedback(current: Plan, remote?: Remote) {
  const [result, set] = useState<{ plan: Plan; request: Remote; rows?: WeeklyResult[] }>()
  useEffect(() => {
    if (!remote) return
    let pending: AbortController | undefined
    const state = { plan: current, request: remote }
    const refresh = () => {
      if (document.hidden || pending) return
      const controller = new AbortController()
      pending = controller
      const { signal } = controller
      void fetchWeeklyResults(current, remote, undefined, signal).then(rows => {
        if (!signal.aborted) set({ ...state, rows })
      }).catch(() => {
        if (!signal.aborted) set(state)
      }).finally(() => { if (pending === controller) pending = undefined })
    }
    refresh()
    const stop = onPageResume(refresh)
    const stopReceipts = watchWorkoutReceipts(current.profileId, () => {
      pending?.abort()
      pending = undefined
      refresh()
    })
    return () => {
      pending?.abort()
      stop()
      stopReceipts()
    }
  }, [current, remote])
  if (!remote) return []
  if (result?.plan !== current || result.request !== remote) return undefined
  return result.rows ?? null
}

type History = { plan: Plan; sessions?: Session[]; error?: string }

export function useTrainingWeek(plan: Plan) {
  const [history, set] = useState<History>()
  useEffect(() => {
    let active = true
    void Promise.all(plan.days.map(async day => {
      const routine = day.workout ?? day.pausedWorkout
      if (!routine) return null
      const session = await trainingStore.read(plan.profileId, routine.id)
      if (session && (session.profileId !== plan.profileId || session.plan.workoutId !== routine.id))
        throw new Error('Sesión ajena a este plan')
      return session
    })).then(results => {
      if (active) set({ plan, sessions: results.filter((s): s is Session => !!s) })
    }, () => {
      if (active) set({ plan, error: 'No se pudo consultar el historial del dispositivo.' })
    })
    return () => { active = false }
  }, [plan])
  const current = history?.plan === plan ? history : undefined
  const sessions = current?.sessions
  return { sessions, error: current?.error, summary: sessions && localWeek(plan, sessions) }
}

export { trainingLine } from '../coach/week-answer'

export function foodLine(plan: Plan, food: FoodState | undefined, error?: string) {
  const unavailable = 'No se pudo verificar el registro de comidas de esta semana.'
  if (!food) return error ? unavailable : 'Consultando comidas…'
  if (food.plan.agenda.profileId !== plan.profileId ||
    food.plan.agenda.monday !== plan.monday) return unavailable
  try {
    const count = food.status === 'review' ? food.recordedSlots :
      weeklyFood(food, plan.days[6].date, plan.monday).recordedSlots
    const total = plan.days.reduce((sum, day) => sum + day.meals.length, 0)
    return count + ' de ' + total + ' comidas registradas'
  } catch {
    return unavailable
  }
}
