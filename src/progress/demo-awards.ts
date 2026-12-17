import type { Plan } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import type { Session } from '../training'
import { sessionSummary } from '../training/summary'
import { calculateMedals } from './awards'
import { byDate, shift, start, validDate } from './core'
import type { Activity, ActivityGoal, MedalCategory, Scheduled, TrainingData } from './types'

type Week = { scheduled: Scheduled[]; sessions: Activity[]; goals: ActivityGoal[] }
type Award = { date: string; category: MedalCategory; names: string[] }

const familyId = 'familia-demo'
const self = { id: 'self', name: 'Tú', email: 'self@example.test' }
const examples = [
  { id: 'luis', name: 'Luis', planned: 3, completed: 2 },
  { id: 'carla', name: 'Carla', planned: 2, completed: 2 },
]
const members = [self, ...examples]
const view: AccountView = {
  status: 'active', name: self.name, email: self.email,
  snapshot: { profile: self, step: 0, revision: 0, answers: {} },
  family: {
    id: familyId, name: 'Familia de ejemplo', households: [{ id: 'casa', name: 'Casa' }],
    members: members.map(({ id, name }) => ({
      id, name, householdId: 'casa', role: id === self.id ? 'admin' : 'member',
    })),
  },
}

function accepted(active: Plan, history: readonly Plan[], today: string) {
  const plans = new Map<string, Plan>()
  for (const plan of [...history, active]) {
    const { monday } = plan
    if (plan.profileId !== active.profileId || !validDate(monday) || monday >= today ||
        monday > active.monday || start(monday, 'week') !== monday) continue
    const previous = plans.get(monday)
    if (plan === active || !previous || plan.revision >= previous.revision) plans.set(monday, plan)
  }
  // Una semana con días ausentes o repetidos no acredita la cobertura del mes.
  return [...plans.values()].filter(({ monday, days }) =>
    days.length === 7 && new Set(days.map(day => day.date)).size === 7 &&
    days.every(day => validDate(day.date) && start(day.date, 'week') === monday)
  ).sort((a, b) => b.monday.localeCompare(a.monday))
}

function schedule({ monday, days }: Plan, workouts: Set<string>): Week {
  const scheduled: Scheduled[] = []
  const sessions: Activity[] = []
  for (const { date, workout } of days) {
    if (!workout?.id.trim() || workouts.has(workout.id)) continue
    workouts.add(workout.id)
    scheduled.push({ familyId, profileId: self.id, date, workoutId: workout.id })
  }
  const goals = [{ familyId, profileId: self.id, monday, sessions: scheduled.length }]
  for (const { id, planned, completed } of examples) {
    goals.push({ familyId, profileId: id, monday, sessions: planned })
    for (let i = 0; i < planned; i++) {
      const date = shift(monday, i)
      const slot = { familyId, profileId: id, date, workoutId: id + '-' + date }
      scheduled.push(slot)
      if (i < completed) sessions.push({ ...slot, complete: true })
    }
  }
  return { scheduled, sessions, goals }
}

function addClosures(weeks: Map<string, Week>, workouts: Set<string>, profileId: string,
  sessions: readonly Session[], today: string) {
  const latest = new Map<string, Session>()
  for (const session of sessions) {
    const id = session.plan.workoutId
    if (session.profileId !== profileId || !workouts.has(id)) continue
    const previous = latest.get(id)
    if (!previous || session.revision > previous.revision ||
        (session.revision === previous.revision && session.atMs > previous.atMs)) latest.set(id, session)
  }
  // Usar la misma fecha civil del dispositivo que el calendario del simulador.
  const clock = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' })
  for (const [workoutId, session] of latest) {
    if (session.mode.type !== 'finished') continue
    const result = sessionSummary(session)
    if (!result?.complete || !Number.isSafeInteger(result.startedAtMs) || result.startedAtMs < 0 ||
        !Number.isSafeInteger(result.endedAtMs) || result.endedAtMs < result.startedAtMs ||
        !Number.isFinite(new Date(result.endedAtMs).getTime())) continue
    const date = clock.format(result.endedAtMs)
    if (!validDate(date) || date >= today) continue
    weeks.get(start(date, 'week'))?.sessions.push({
      familyId, profileId: self.id, workoutId, date, complete: true,
    })
  }
}

function winners(date: string, data: TrainingData, monthly: boolean): Award[] {
  const groups = new Map<MedalCategory, string[]>()
  for (const { category, profileId } of calculateMedals(view, data, date)) {
    if ((category === 'personOfMonth') !== monthly) continue
    const names = groups.get(category) ?? []
    names.push(members.find(member => member.id === profileId)!.name)
    groups.set(category, names)
  }
  return [...groups].map(([category, names]) => ({ date, category, names }))
}

function monthWinners(weeks: ReadonlyMap<string, Week>, end: string) {
  const first = start(end, 'month')
  const month: Week[] = []
  // El lunes de la primera semana puede pertenecer al mes anterior.
  for (let monday = start(first, 'week'); monday <= end; monday = shift(monday, 7)) {
    const week = weeks.get(monday)
    if (!week) return []
    month.push(week)
  }
  return winners(end, {
    scheduled: month.flatMap(week => week.scheduled),
    sessions: month.flatMap(week => week.sessions),
  }, true)
}

/** Solo períodos terminados. El día previsto y el día de cierre se conservan por separado. */
export function demoAwards(active: Plan, history: readonly Plan[], sessions: readonly Session[], today: string): Award[] {
  if (!active.profileId.trim() || !validDate(active.monday) || start(active.monday, 'week') !== active.monday ||
      !validDate(today)) return []
  const plans = accepted(active, history, today)
  const workouts = new Set<string>()
  const weeks = new Map(plans.map(plan => [plan.monday, schedule(plan, workouts)]))
  addClosures(weeks, workouts, active.profileId, sessions, today)

  const rows: Award[] = []
  for (const [monday, week] of weeks) {
    const sunday = shift(monday, 6)
    if (sunday < today) {
      const previous = shift(monday, -7)
      const prior = weeks.get(previous)?.sessions ?? []
      // Como en demoFamily, solo Luis tiene una referencia anterior al primer plan.
      const baseline = monday === plans.at(-1)?.monday
        ? [{ familyId, profileId: 'luis', workoutId: 'anterior', date: previous, complete: true }] : []
      rows.push(...winners(sunday, { ...week, sessions: [...prior, ...baseline, ...week.sessions] }, false))
    }

    // El último día del mes puede caer a mitad de la semana activa.
    const nextMonday = shift(monday, 7)
    const firstOfMonth = start(nextMonday, 'month')
    if (firstOfMonth > monday && firstOfMonth <= today)
      rows.push(...monthWinners(weeks, shift(firstOfMonth, -1)))
  }
  return rows.sort((a, b) => byDate(b, a))
}
