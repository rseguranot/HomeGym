import { describe, expect, it } from 'vitest'
import type { Plan, Workout } from '../../src/contracts'
import { withBreaks } from '../../src/domain/breaks'
import { shift } from '../../src/progress/core'
import { demoFamily } from '../../src/progress/demo-family'
import { planSession, startSession, stepSession, type Command, type Session } from '../../src/training'
import { example } from '../domain/example'

function week(monday = '2026-12-28'): Plan {
  return {
    profileId: 'perfil-de-prueba', monday, revision: 1, reason: 'Nota privada',
    days: Array.from({ length: 7 }, (_, i) => ({
      date: shift(monday, i), meals: [],
      workout: [0, 2, 6].includes(i) ? {
        id: 'rutina-' + i, title: 'Rutina privada', time: '08:00', minutes: 1,
        exercises: ['Plancha de rodillas'],
      } : undefined,
    })),
  }
}

const plan = week()
const start = (workout: Workout) => startSession(plan.profileId, planSession(workout, example), 0)
const act = (s: Session, command: Command) => stepSession(s, {
  type: 'command', command, atMs: s.atMs, source: 'touch', id: 'orden-' + s.revision,
}).session
const finish = (s: Session) => act(s, {
  type: 'feedback', feedback: { feeling: 'Comentario privado', difficulty: 'Muy difícil' },
})
const completed = plan.days.flatMap(({ workout }) => workout
  ? [finish(stepSession(start(workout), { type: 'tick', atMs: 60_000 }).session)]
  : [])

describe('Familia simulada del dispositivo', () => {
  it('mantiene el orden y comparte las medallas empatadas del domingo al cruzar de año', () => {
    expect(demoFamily(plan, [])).toStrictEqual([
      { id: 'self', name: 'Tú', completed: 0, planned: 3, medals: [] },
      { id: 'luis', name: 'Luis', completed: 2, planned: 3, medals: ['activity', 'consistency', 'improvement'] },
      { id: 'carla', name: 'Carla', completed: 2, planned: 2, medals: ['activity', 'consistency', 'goals'] },
    ])
  })

  it('recalcula el empate y el resultado tras la tercera sesión sin duplicar cierres', () => {
    const [first, second, sunday] = completed
    const tie = demoFamily(plan, [second, first, first])
    expect(tie[0]).toMatchObject({ completed: 2, planned: 3, medals: ['activity', 'consistency'] })
    expect(tie.slice(1)).toEqual(demoFamily(plan, []).slice(1))
    const final = demoFamily(plan, [sunday, first, second, sunday])
    expect(final.map(row => row.medals)).toEqual([
      ['activity', 'consistency', 'goals'], ['improvement'], ['goals'],
    ])
    expect(final[0].completed).toBe(3)
    expect(tie[0].completed).toBe(2)
  })

  it('ignora sesiones parciales, pendientes, fuera del plan o de otros perfiles, incluso los nombres de la demo', () => {
    const initial = start(plan.days[0].workout!)
    const partial = finish(act(act(initial, { type: 'finish' }), { type: 'confirm' }))
    const pending = stepSession(start(plan.days[2].workout!), { type: 'tick', atMs: 60_000 }).session
    const outside = { ...completed[2], plan: { ...completed[2].plan, workoutId: 'otra-semana' } }
    const foreign = ['self', 'luis', 'carla'].map(profileId => ({ ...completed[2], profileId }))
    expect(demoFamily(plan, [partial, pending, outside, ...foreign])).toEqual(demoFamily(plan, []))
    const recent = { ...initial, revision: completed[0].revision + 1 }
    expect(demoFamily(plan, [recent, completed[0]])).toEqual(demoFamily(plan, []))
  })

  it('respeta los descansos y evita asignar una meta a una semana sin rutinas', () => {
    const rest = withBreaks(plan, [{ from: plan.monday, through: '2027-01-03' }])
    expect(demoFamily(rest, completed)[0]).toEqual({
      id: 'self', name: 'Tú', planned: 0, completed: 0, medals: [],
    })
    const one = withBreaks(rest, [{ from: plan.monday, through: '2027-01-02' }])
    expect(demoFamily(one, completed)[0]).toMatchObject({ planned: 1, completed: 1, medals: ['goals'] })
  })

  it('limita el cierre a la semana aunque el domingo sea el último día del mes', () => {
    const endOfMonth = week('2026-05-25')
    expect(demoFamily(endOfMonth, completed)).toEqual(demoFamily(plan, completed))
  })

  it('solo devuelve los campos públicos de la demo y deja intactos el plan y las sesiones', () => {
    const sessions = Object.freeze([...completed])
    const before = structuredClone({ plan, sessions })
    const rows = demoFamily(plan, sessions)
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(['completed', 'id', 'medals', 'name', 'planned'])
    }
    expect(JSON.stringify(rows)).not.toMatch(/perfil-de-prueba|privad|difícil|@|rutina-|peso|foto/i)
    expect({ plan, sessions }).toEqual(before)
  })
})
