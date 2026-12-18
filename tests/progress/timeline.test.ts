import { describe, expect, it } from 'vitest'
import type { Plan, Workout } from '../../src/contracts'
import type { DemoSnapshot } from '../../src/data/planner'
import { withBreaks } from '../../src/domain/breaks'
import { shift } from '../../src/progress/core'
import { demoTimeline, timelineWithConflicts, type TimelineItem, type TimelineJournal } from '../../src/progress/timeline'
import { planSession, startSession, stepSession, type Command, type Session } from '../../src/training'
import { example } from '../domain/example'

const profile = { id: 'perfil-local', name: 'Prueba privada', email: 'perfil@example.test' }
const base: DemoSnapshot = { profile, answers: { age: 21 }, step: 1, revision: 4 }
const first: Workout = {
  id: 'rutina-uno', title: 'Título privado', time: '07:00', minutes: 1, exercises: ['Media sentadilla'],
}
const second = { ...first, id: 'rutina-dos', exercises: ['Plancha de rodillas'] }
const third = { ...first, id: 'rutina-tres' }
function plan(monday: string, revision: number, ...workouts: Workout[]): Plan {
  return {
    monday, revision, profileId: profile.id, reason: 'Motivo privado',
    days: Array.from({ length: 7 }, (_, i) => ({ date: shift(monday, i), meals: [], workout: workouts[i] })),
  }
}
const past = plan('2026-12-28', 1, first, second)
const active = plan('2027-01-04', 2, third)
const snapshot = { ...base, history: [past], active }
const journal: TimelineJournal = {
  profileId: profile.id, revision: 1,
  records: [{ date: '2027-01-01', adult: true, weight: { value: 160, unit: 'lb' }, measures: { waist: 82 } }],
}

const start = (workout: Workout, iso = '2027-01-04T03:30:00Z') =>
  startSession(profile.id, planSession(workout, example), Date.parse(iso))
const act = (s: Session, command: Command, ms = 0) => stepSession(s, {
  type: 'command', id: 'orden-' + s.revision, source: 'touch', command, atMs: s.atMs + ms,
}).session
const finish = (s: Session, ms = 0) => act(s, {
  type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: 'Nota privada' },
}, ms)
const corrected = finish(act(start(first), { type: 'correct', reps: 7 }, 30_000), 30_000)

describe('Cierres privados pendientes de revisión', () => {
  it('compara la misma rutina reprogramada sin ofrecer notas ni mezclar cierres ajenos', () => {
    const originalDate = '2026-12-28'
    const session = finish(start({ ...first, id: profile.id + '-' + originalDate + '-w' }), 60_000)
    const remote: TimelineItem = { id: 'session:2026-12-30', date: '2027-01-02', kind: 'session',
      title: 'Cierre anticipado', detail: '35 s · 4 repeticiones', workoutRef: originalDate }
    const unrelated: TimelineItem = { ...remote, id: 'session:2026-12-31', workoutRef: '2026-12-30', detail: '8 min' }
    const rows = timelineWithConflicts(profile.id, [unrelated, remote], [session, { ...session, profileId: 'otro' }])
    const review = rows.filter(row => row.title.endsWith('Pendiente de revisión'))
    expect(review).toHaveLength(1)
    expect(review[0].date).toBe('2027-01-03')
    expect(review[0].detail).toMatch(/En este dispositivo: 1 min.*Aceptado en tu cuenta: Cierre anticipado, 35 s · 4 repeticiones/)
    expect(review[0].detail).not.toMatch(/8 min|Nota privada/)
    expect(rows).toContain(remote)
  })
})

describe('Línea de tiempo del simulador', () => {
  it('ordena planes, bitácora y cierres sin mutar ni proyectar identificadores o notas', () => {
    const sessions = Object.freeze([corrected, corrected])
    const original = structuredClone({ snapshot, journal, sessions })
    const rows = demoTimeline(snapshot, journal, sessions, 'kg')
    expect(rows).toEqual([
      { id: 'plan:2027-01-04', date: '2027-01-04', kind: 'plan', title: 'Plan actual', detail: '1 sesión prevista' },
      { id: 'session:2026-12-28', date: '2027-01-03', kind: 'session', title: 'Sesión completada',
        detail: '1 min · 7 repeticiones' },
      { id: 'journal:2027-01-01', date: '2027-01-01', kind: 'journal', title: 'Peso y medidas',
        detail: 'Peso 72.57 kg · Cintura 82 cm' },
      { id: 'plan:2026-12-28', date: '2026-12-28', kind: 'plan', title: 'Plan aceptado', detail: '2 sesiones previstas' },
    ])
    expect({ snapshot, journal, sessions }).toEqual(original)
  })

  it('fecha el cierre en la zona solicitada y conserva eventos diferentes del mismo día', () => {
    const hold = finish(start(second), 60_000)
    const rows = demoTimeline(snapshot, undefined, [hold, corrected], 'lb', 'UTC')
    expect(rows.filter(row => row.date === active.monday)).toHaveLength(3)
    expect(rows.find(row => row.id === 'session:2026-12-29')?.detail).toBe('1 min')
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length)
    expect(demoTimeline(snapshot, undefined, [corrected, hold], 'lb', 'UTC')).toEqual(rows)
  })

  it('mantiene cierres anticipados al programar un descanso, sin contarlos en la meta', () => {
    const paused = withBreaks(active, [{ from: active.monday, through: active.monday }])
    const closing = act(act(start(third, '2027-01-05T08:00:00Z'), { type: 'finish' }, 9000), { type: 'confirm' })
    const rows = demoTimeline({ ...base, active: paused }, undefined, [closing, finish(closing)])
    expect(rows).toMatchObject([
      { date: '2027-01-05', title: 'Cierre anticipado', detail: '9 s · 3 repeticiones' },
      { title: 'Plan actual', detail: '0 sesiones previstas' },
    ])
  })

  it('elige la revisión más reciente del historial y da prioridad al plan actual de cada semana', () => {
    const archived = plan(past.monday, 2, second)
    const state = { ...snapshot, history: [archived, past, archived, plan(active.monday, 3, first, second)] }
    expect(demoTimeline(state, undefined, [corrected])).toMatchObject([
      { title: 'Plan actual', detail: '1 sesión prevista' },
      { title: 'Plan aceptado', detail: '1 sesión prevista' },
    ])
  })

  it('descarta planes, sesiones y bitácoras ajenos, borradores y rutinas sin plan aceptado', () => {
    const foreign = { ...past, profileId: 'otro', revision: 10 }
    const state = { ...base, history: [foreign], active: { ...active, profileId: 'otro' }, draft: past }
    expect(demoTimeline(state, { ...journal, profileId: 'otro' }, [corrected, finish(start(third), 60_000)])).toEqual([])
    const alien = { ...corrected, profileId: 'otro', revision: 100 }
    const unknown = finish(start({ ...first, id: 'fuera-del-plan' }), 60_000)
    expect(demoTimeline(snapshot, undefined, [unknown, alien, corrected]))
      .toEqual(demoTimeline(snapshot, undefined, [corrected]))
    expect(demoTimeline({ ...snapshot, profile: { ...profile, id: '  ' } }, journal, [corrected])).toEqual([])
  })

  it('solo presenta la última revisión de la sesión si tiene valoración guardada y fechas válidas', () => {
    const closing = stepSession(start(first), { type: 'tick', atMs: corrected.atMs }).session
    const pending = { ...closing, revision: corrected.revision + 1 }
    const invalid = { ...finish(start(third), 60_000), startedAtMs: Number.NaN }
    expect(demoTimeline(snapshot, undefined, [pending, corrected, start(second), invalid])).toEqual(demoTimeline(snapshot))
  })

  it.each([15, 16, 17, undefined, NaN, 18.5, 111])('protege la bitácora con edad %s', age => {
    const state = { ...snapshot, answers: { age } }
    expect(demoTimeline(state, journal, [corrected])).toEqual(demoTimeline(snapshot, undefined, [corrected]))
  })

  it('al cumplir 18 años conserva la privacidad de los registros de adolescencia', () => {
    const records = [
      { ...journal.records[0], date: '2026-01-01', adult: false },
      { ...journal.records[0], date: '2026-12-31', profileId: 'otro' },
      ...journal.records,
    ]
    expect(demoTimeline({ ...base, answers: { age: 18 } }, { ...journal, records }))
      .toMatchObject([{ date: '2027-01-01', detail: 'Peso 160 lb · Cintura 82 cm' }])
  })

  it('acepta una bitácora sin planes, toma la última corrección y omite fechas y valores inválidos', () => {
    const records = [
      ...journal.records,
      { adult: true, date: '2027-01-01', measures: { arms: 30, chest: -1 } },
      { adult: true, date: '2027-02-29', measures: { waist: 90 } },
      { adult: true, date: '2027-01-02', measures: { chest: Infinity } },
      { adult: true, date: '2028-02-29', weight: { value: 70, unit: 'kg' as const } },
    ]
    expect(demoTimeline(base, { ...journal, records })).toMatchObject([
      { date: '2028-02-29', detail: 'Peso 154.32 lb' }, { date: '2027-01-01', detail: 'Brazos 30 cm' },
    ])
    expect(demoTimeline(base)).toEqual([])
  })
})
