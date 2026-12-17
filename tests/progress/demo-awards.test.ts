import { describe, expect, it } from 'vitest'
import type { Plan } from '../../src/contracts'
import { withBreaks } from '../../src/domain/breaks'
import { shift } from '../../src/progress/core'
import { demoAwards } from '../../src/progress/demo-awards'
import { demoFamily } from '../../src/progress/demo-family'
import { planSession, startSession, stepSession, type Command, type Session } from '../../src/training'
import { example } from '../domain/example'

const profileId = 'perfil-local'
function week(monday: string, days = [0, 2, 6]): Plan {
  return {
    profileId, monday, revision: 1, reason: 'Motivo privado',
    days: Array.from({ length: 7 }, (_, i) => ({
      date: shift(monday, i), meals: [],
      workout: days.includes(i) ? {
        id: 'rutina-' + shift(monday, i), title: 'Rutina privada', time: '08:00',
        minutes: 1, exercises: ['Plancha de rodillas'],
      } : undefined,
    })),
  }
}

function begin(plan: Plan, index: number, at = plan.days[index].date + 'T08:00:00') {
  return startSession(plan.profileId, planSession(plan.days[index].workout!, example), Date.parse(at))
}
const act = (s: Session, command: Command, atMs = s.atMs) => stepSession(s, {
  type: 'command', source: 'touch', command, atMs, id: 'orden-' + s.revision,
}).session
const finish = (s: Session, atMs = s.atMs) => act(s, {
  type: 'feedback', feedback: { feeling: 'Nota privada', difficulty: 'Adecuada' },
}, atMs)
function done(plan: Plan, index: number, at?: string) {
  const start = begin(plan, index, at)
  return finish(stepSession(start, { type: 'tick', atMs: start.atMs + 60_000 }).session)
}
const monthly = (rows: ReturnType<typeof demoAwards>) => rows.filter(row => row.category === 'personOfMonth')
const first = week('2026-12-28')
const next = week('2027-01-04')

describe('Vitrina de medallas del simulador', () => {
  it('cierra el domingo a partir del lunes local sin adelantar resultados ni simular semanas sin plan', () => {
    expect(demoAwards(first, [], [], '2027-01-03')).toEqual([])
    expect(demoAwards(next, [], [], '2027-01-03')).toEqual([])
    const initial = demoAwards(first, [], [], next.monday)
    expect(initial).toEqual([
      { date: '2027-01-03', category: 'activity', names: ['Luis', 'Carla'] },
      { date: '2027-01-03', category: 'consistency', names: ['Luis', 'Carla'] },
      { date: '2027-01-03', category: 'improvement', names: ['Luis'] },
      { date: '2027-01-03', category: 'goals', names: ['Carla'] },
    ])
    expect(demoAwards(first, [], [], '2027-05-01')).toEqual(initial)
    expect(demoAwards(next, [first], [], '2027-01-10')).toEqual(initial)
  })

  it('comparte empates según demoFamily y limita la salida a fecha, categoría y nombres ficticios', () => {
    const plan = week(first.monday, [0, 2])
    const a = done(plan, 0), b = done(plan, 2)
    const sessions = Object.freeze([b, a, b])
    const history = Object.freeze([plan, first, plan])
    const before = structuredClone({ plan, history, sessions })
    const rows = demoAwards(plan, history, sessions, next.monday)
    expect(rows).toEqual([
      { date: '2027-01-03', category: 'activity', names: ['Tú', 'Luis', 'Carla'] },
      { date: '2027-01-03', category: 'consistency', names: ['Tú', 'Luis', 'Carla'] },
      { date: '2027-01-03', category: 'improvement', names: ['Luis'] },
      { date: '2027-01-03', category: 'goals', names: ['Tú', 'Carla'] },
    ])
    for (const member of demoFamily(plan, sessions))
      expect(rows.filter(row => row.names.includes(member.name)).map(row => row.category)).toEqual(member.medals)
    expect({ plan, history, sessions }).toEqual(before)
  })

  it('separa el día programado, el cierre local y una valoración guardada después de medianoche', () => {
    const late = done(first, 2, '2026-12-31T11:00:00')
    const sun = begin(first, 6, '2027-01-03T23:58:30')
    const closing = stepSession(sun, { type: 'tick', atMs: sun.atMs + 60_000 }).session
    const delayed = finish(closing, Date.parse('2027-01-04T00:01:00'))
    const rows = demoAwards(first, [], [done(first, 0), late, delayed], next.monday)
    expect(rows.find(row => row.category === 'activity')?.names).toEqual(['Tú'])
    expect(rows.find(row => row.category === 'consistency')?.names).toEqual(['Tú', 'Luis', 'Carla'])
    expect(rows.find(row => row.category === 'goals')?.names).toEqual(['Tú', 'Carla'])
  })

  it('un cierre de madrugada cuenta en su semana real y no como constancia del domingo', () => {
    const midnight = done(first, 6, '2027-01-03T23:59:30')
    const sessions = [done(first, 0), midnight, done(next, 2)]
    const rows = demoAwards(next, [first], sessions, '2027-01-11')
    expect(rows.filter(row => row.names.includes('Tú'))).toEqual([
      { date: '2027-01-10', category: 'activity', names: ['Tú', 'Luis', 'Carla'] },
      { date: '2027-01-10', category: 'improvement', names: ['Tú'] },
    ])
    expect(demoAwards(next, [first], sessions, next.monday)).toEqual(demoAwards(first, [], [], next.monday))
  })

  it('sin datos previos propios no concede superación al titular ni repite la referencia inicial de Luis', () => {
    const sessions = [done(next, 0), done(next, 2), done(next, 6)]
    const rows = demoAwards(next, [first, first], sessions, '2027-01-11')
    expect(rows.filter(row => row.category === 'improvement')).toEqual([
      { date: '2027-01-03', category: 'improvement', names: ['Luis'] },
    ])
    expect(rows.map(row => row.date)).toEqual(rows.map(row => row.date).sort().reverse())
    const withPrior = demoAwards(next, [first], [done(first, 0), ...sessions], '2027-01-11')
    expect(withPrior.find(row => row.category === 'improvement')?.names).toEqual(['Tú'])
  })

  it('rechaza planes y sesiones ajenos, pausas, revisiones antiguas, valoraciones pendientes y cierres parciales', () => {
    const own = done(first, 0)
    const newer = { ...begin(first, 0), revision: own.revision + 1 }
    const other = week('2026-12-21', [0])
    const foreign = ['self', 'luis', 'carla'].map(profileId => ({ ...other, profileId }))
    const pending = stepSession(begin(first, 2), { type: 'tick', atMs: done(first, 2).atMs }).session
    const partial = finish(act(act(begin(first, 2), { type: 'finish' }), { type: 'confirm' }))
    const paused = withBreaks(first, [{ from: '2027-01-03', through: '2027-01-03' }])
    const sessions = [
      newer, own, pending, partial, done(first, 6), done(other, 0),
      ...foreign.flatMap(plan => [done(plan, 0), { ...own, profileId: plan.profileId, revision: 100 }]),
    ]
    expect(demoAwards(paused, foreign, sessions, next.monday)).toEqual(demoAwards(first, [], [], next.monday))
    const original = done(first, 0)
    const invalid = { ...original, startedAtMs: NaN }
    expect(demoAwards(week(first.monday, [0]), [], [invalid], next.monday)).toEqual(demoAwards(first, [], [], next.monday))
  })

  it('elige la revisión más reciente del historial y da prioridad al plan activo', () => {
    const archived = { ...week(first.monday, [0]), revision: 3 }
    const duplicate = { ...week(next.monday, [0]), revision: 99 }
    const sessions = [done(first, 0), done(next, 0)]
    const rows = demoAwards(next, [archived, first, duplicate, { ...first, profileId: 'otro', revision: 4 }],
      sessions, '2027-01-11')
    expect(rows.filter(row => row.names.includes('Tú'))).toEqual([
      { date: '2027-01-03', category: 'goals', names: ['Tú', 'Carla'] },
    ])
  })

  const february = Array.from({ length: 5 }, (_, i) => week(shift('2024-01-29', i * 7), [0, 3, 6]))
  const active = february[4]
  const history = february.slice(0, 4)
  const februarySessions = february.flatMap(plan => plan.days.flatMap(({ date, workout }, i) =>
    date.startsWith('2024-02') && workout ? [done(plan, i)] : []))

  it('cierra febrero bisiesto el primero de marzo, antes del domingo, con empate por porcentaje', () => {
    expect(monthly(demoAwards(active, history, februarySessions, '2024-02-29'))).toEqual([])
    const rows = demoAwards(active, [...history].reverse(), [...februarySessions, ...februarySessions], '2024-03-01')
    expect(rows[0]).toEqual({ date: '2024-02-29', category: 'personOfMonth', names: ['Tú', 'Carla'] })
    expect(monthly(rows)).toHaveLength(1)
    expect(rows[1].date).toBe('2024-02-25')
    const late = done(active, 3, '2024-03-01T07:00:00')
    const missing = demoAwards(active, history, [...februarySessions.slice(0, -1), late], '2024-03-02')
    expect(monthly(missing)[0].names).toEqual(['Carla'])
  })

  it('descarta meses sin cobertura del primer día, de un tramo central o del cierre', () => {
    for (const i of [0, 2, 4]) {
      const incomplete = february.filter((_, index) => i !== index)
      const foreign = { ...february[i], profileId: 'otro' }
      const repeated = [...incomplete, ...incomplete, foreign]
      const rows = demoAwards(week('2024-03-04'), repeated, februarySessions, '2024-03-05')
      expect(monthly(rows)).toEqual([])
    }
    const bad = { ...history[2], days: [...history[2].days.slice(0, 6), history[2].days[0]] }
    expect(monthly(demoAwards(active, [history[0], history[1], bad, history[3]], [], '2024-03-01'))).toEqual([])
  })

  it('al terminar un mes en domingo conserva los dos cierres sin duplicar categorías', () => {
    const weeks = Array.from({ length: 5 }, (_, i) => week(shift('2026-04-27', i * 7), []))
    const rows = demoAwards(weeks[4], weeks, [], '2026-06-01')
    const last = rows.filter(row => row.date === '2026-05-31')
    expect(last.map(row => row.category)).toEqual(['activity', 'consistency', 'goals', 'personOfMonth'])
    expect(monthly(rows)).toEqual([{ date: '2026-05-31', category: 'personOfMonth', names: ['Carla'] }])
    expect(new Set(rows.map(row => row.date + row.category)).size).toBe(rows.length)
  })

  it('mantiene separados dos meses completos al cruzar de año y respeta los descansos programados', () => {
    const plans = Array.from({ length: 9 }, (_, i) => week(shift('2026-11-30', i * 7), [2]))
    const rest = withBreaks(plans[2], [{ from: plans[2].monday, through: '2026-12-20' }])
    const days = plans.map(plan => plan === plans[2] ? rest : plan)
    const sessions = days.filter(plan => plan.days[2].workout && plan.days[2].date.startsWith('2026-12'))
      .map(plan => done(plan, 2))
    expect(monthly(demoAwards(days[8], days.slice(0, 8), sessions, '2027-02-01'))).toEqual([
      { date: '2027-01-31', category: 'personOfMonth', names: ['Carla'] },
      { date: '2026-12-31', category: 'personOfMonth', names: ['Tú', 'Carla'] },
    ])
  })

  it('omite fechas civiles inválidas y perfiles vacíos', () => {
    expect(demoAwards(first, [], [], '2027-02-29')).toEqual([])
    expect(demoAwards({ ...next, profileId: ' ' }, [first], [], '2027-01-11')).toEqual([])
    expect(demoAwards({ ...first, monday: '2026-12-29' }, [], [], next.monday)).toEqual([])
  })
})
