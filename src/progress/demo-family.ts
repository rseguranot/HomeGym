import type { Plan } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import type { Session } from '../training'
import { calculateMedals } from './awards'
import { shift } from './core'
import { localWeek } from './local-week'
import type { Activity, MedalCategory, Scheduled } from './types'

type DemoRow = {
  id: string
  name: string
  completed: number
  planned: number
  medals: readonly MedalCategory[]
}

const familyId = 'familia-demo'
const self = { id: 'self', name: 'Tú', email: 'self@example.test' }

/** Cierre simulado del domingo. Del perfil local solo se toman los dos totales de la semana. */
export function demoFamily(plan: Plan, sessions: readonly Session[]): DemoRow[] {
  const { completed, planned } = localWeek(plan, sessions)
  const rows = [
    { id: self.id, name: self.name, completed, planned },
    { id: 'luis', name: 'Luis', completed: 2, planned: 3 },
    { id: 'carla', name: 'Carla', completed: 2, planned: 2 },
  ]
  const view: AccountView = {
    status: 'active', name: self.name, email: self.email,
    snapshot: { profile: self, revision: 0, step: 0, answers: {} },
    family: {
      id: familyId, name: 'Familia de ejemplo',
      households: [{ id: 'casa', name: 'Casa' }],
      members: rows.map(({ id, name }) => ({
        id, name, householdId: 'casa', role: id === self.id ? 'admin' : 'member',
      })),
    },
  }

  // En la simulación cada cierre ocupa un día previsto distinto. Solo Luis tiene
  // una referencia ficticia anterior para mostrar la medalla de superación.
  const scheduled: Scheduled[] = []
  const activity: Activity[] = [
    { familyId, profileId: 'luis', workoutId: 'anterior', date: shift(plan.monday, -7), complete: true },
  ]
  for (const row of rows) {
    for (let i = 0; i < row.planned; i++) {
      const date = shift(plan.monday, i)
      const slot = { familyId, profileId: row.id, workoutId: row.id + '-' + i, date }
      scheduled.push(slot)
      if (i < row.completed) activity.push({ ...slot, complete: true })
    }
  }
  const goals = rows.map(row => ({
    familyId, profileId: row.id, monday: plan.monday, sessions: row.planned,
  }))
  const medals = calculateMedals(view, { scheduled, sessions: activity, goals }, shift(plan.monday, 6))
  return rows.map(row => ({
    ...row,
    // Una sola semana no permite determinar quién destacó durante el mes completo.
    medals: medals.filter(m => m.profileId === row.id && m.category !== 'personOfMonth').map(m => m.category),
  }))
}
