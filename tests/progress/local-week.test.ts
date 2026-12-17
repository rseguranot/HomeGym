import { describe, expect, it } from 'vitest'
import type { Plan, Workout } from '../../src/contracts'
import type { WeeklyResult } from '../../src/contracts/workout'
import { withBreaks } from '../../src/domain/breaks'
import { combinedWeek, localWeek } from '../../src/progress/local-week'
import {
  planSession, startSession, stepSession, type Command, type Feedback, type Session,
} from '../../src/training'
import { example } from '../domain/example'

const monday: Workout = {
  id: 'lunes', title: 'Rutina de prueba', time: '07:00', minutes: 1, exercises: ['Media sentadilla'],
}
const wednesday = { ...monday, id: 'miércoles', exercises: ['Plancha de rodillas'] }
const friday = { ...monday, id: 'viernes' }
const plan: Plan = {
  profileId: 'demo', monday: '2026-12-28', revision: 1, reason: 'Prueba',
  days: [
    { date: '2026-12-28', meals: [], workout: monday },
    { date: '2026-12-29', meals: [] },
    { date: '2026-12-30', meals: [], workout: wednesday },
    { date: '2026-12-31', meals: [] },
    { date: '2027-01-01', meals: [], workout: friday },
    { date: '2027-01-02', meals: [] },
    { date: '2027-01-03', meals: [] },
  ],
}
const start = (workout: Workout, profileId = plan.profileId) =>
  startSession(profileId, planSession(workout, example), 0)
const tick = (s: Session, atMs: number) => stepSession(s, { type: 'tick', atMs }).session
const act = (s: Session, command: Command, atMs = s.atMs) => stepSession(s, {
  type: 'command', source: 'touch', id: 'orden-' + s.revision, atMs, command,
}).session
const finish = (s: Session, answers: Partial<Feedback> = {}) => act(s, {
  type: 'feedback', feedback: { feeling: 'Nota privada de prueba', difficulty: 'Adecuada', ...answers },
})
const complete = (workout: Workout) => finish(tick(start(workout), 60_000))
const early = act(act(start(friday), { type: 'finish' }, 9_000), { type: 'confirm' })

describe('Avance semanal del dispositivo', () => {
  it('cuenta los cierres una sola vez y conserva las correcciones, las planchas y el tiempo sin pausas', () => {
    const corrected = act(start(monday), { type: 'correct', reps: 7 }, 30_000)
    const paused = act(corrected, { type: 'pause' })
    const resumed = act(paused, { type: 'resume' }, 90_000)
    const done = finish(tick(resumed, 120_000))
    const sessions = Object.freeze([done, paused, done, complete(wednesday), finish(early)])
    const original = structuredClone({ plan, sessions })
    const result = localWeek(plan, sessions)
    expect(result).toEqual({
      planned: 3, completed: 2, partial: 1, remaining: 1, reps: 10, activeMs: 129_000,
      percent: 67, feedback: expect.stringMatching(/constancia/),
    })
    expect(localWeek(plan, [...sessions].reverse())).toEqual(result)
    expect({ plan, sessions }).toEqual(original)
  })

  it('descarta otros perfiles y rutinas ajenas antes de elegir la revisión más reciente', () => {
    const own = complete(monday)
    const foreign = finish(tick(start(monday, 'otro'), 60_000), { difficulty: 'Muy difícil' })
    const outside = complete({ ...monday, id: 'otra-semana' })
    const sessions = [own, { ...foreign, revision: 30 }, outside]
    const result = localWeek(plan, sessions)
    expect(result).toEqual(localWeek(plan, [own]))
    expect(result).toMatchObject({ completed: 1, partial: 0, reps: 10, activeMs: 60_000, percent: 33 })
  })

  it('solo contabiliza la última revisión y exige una valoración guardada', () => {
    const prior = complete(monday)
    const closing = tick(start(monday), 60_000)
    const sessions = [
      { ...closing, revision: prior.revision + 1 }, prior,
      act(start(wednesday), { type: 'pause' }, 4_000), early, start(friday),
    ]
    expect(localWeek(plan, sessions)).toEqual(localWeek(plan, []))
    expect(localWeek(plan, sessions)).toMatchObject({
      planned: 3, completed: 0, partial: 0, remaining: 3, percent: 0, activeMs: 0, reps: 0,
    })
  })

  it('desempata revisiones con la hora del último evento y respeta una corrección de cero', () => {
    const corrected = act(start(monday), { type: 'correct', reps: 0 }, 30_000)
    const later = finish(tick(corrected, 60_000))
    const earlier = finish(act(act(start(monday), { type: 'finish' }, 15_000), { type: 'confirm' }))
    expect(earlier.revision).toBe(later.revision)
    for (const rows of [[earlier, later], [later, earlier]]) {
      expect(localWeek(plan, rows)).toMatchObject({ completed: 1, partial: 0, reps: 0, activeMs: 60_000 })
    }
  })

  it('deja las rutinas en descanso en el historial y las recupera al reactivar la fecha', () => {
    const sessions = [complete(monday), complete(wednesday), finish(early, { shortOnTime: true })]
    const rest = withBreaks(plan, [{ from: plan.monday, through: '2027-01-03' }])
    expect(localWeek(rest, sessions)).toEqual({
      planned: 0, completed: 0, partial: 0, remaining: 0, reps: 0, activeMs: 0,
      percent: null, feedback: expect.stringMatching(/no tienes entrenamientos/),
    })
    const one = withBreaks(rest, [{ from: '2026-12-29', through: '2027-01-03' }])
    expect(localWeek(one, sessions)).toEqual({
      planned: 1, completed: 1, partial: 0, remaining: 0, reps: 10, activeMs: 60_000,
      percent: 100, feedback: expect.stringMatching(/Completaste todas/),
    })
    expect(localWeek(withBreaks(rest), sessions)).toEqual(localWeek(plan, sessions))
  })

  it('evita duplicar la meta si aparece dos veces el mismo identificador de rutina', () => {
    const repeated = { ...plan, days: [...plan.days, plan.days[0]] }
    const sessions = [complete(monday), complete(wednesday), complete(friday)]
    expect(localWeek(repeated, sessions)).toEqual(localWeek(plan, sessions))
    expect(localWeek(repeated, sessions).percent).toBe(100)
  })

  it.each([
    [{ difficulty: 'Adecuada', shortOnTime: true }, /tiempo/],
    [{ difficulty: 'Muy difícil', shortOnTime: false }, /más suave/],
    [{ difficulty: 'Muy difícil', shortOnTime: true }, /más corta y de menor dificultad/],
    [{ difficulty: 'Fácil' }, /parte de tu entrenamiento/],
  ] as const)('orienta según las respuestas explícitas %o sin divulgar el comentario personal', (answers, text) => {
    const session = finish(early, { ...answers, feeling: 'Nota privada sobre una lesión' })
    const result = localWeek(plan, [session])
    expect(result).toMatchObject({ partial: 1, completed: 0, remaining: 3, reps: 3, activeMs: 9_000, percent: 0 })
    expect(result.feedback).toMatch(text)
    expect(JSON.stringify(result)).not.toMatch(/nota privada|lesión|perfil|tratamiento|peso/i)
  })
})

describe('Avance semanal del dispositivo y la cuenta', () => {
  const confirmed: WeeklyResult = {
    profileId: plan.profileId, workoutId: monday.id, scheduledDate: plan.monday,
    revision: 1, endedAtMs: Date.parse('2026-12-28T12:00:00Z'),
    activeMs: 15_000, recordedReps: 4, complete: false,
    feedback: { difficulty: 'Adecuada', shortOnTime: true },
  }
  const hold: WeeklyResult = {
    ...confirmed, workoutId: wednesday.id, scheduledDate: plan.days[2].date,
    endedAtMs: Date.parse('2026-12-30T12:00:00Z'), activeMs: 60_000, recordedReps: 0,
    complete: true, feedback: { difficulty: 'Muy difícil' },
  }

  it('combina por fecha del calendario, mantiene los parciales y sustituye el cierre local de mayor revisión', () => {
    const otherDevice = { ...confirmed, feedback: { ...confirmed.feedback, feeling: 'Comentario privado' } }
    const sessions = Object.freeze([complete(friday), { ...complete(monday), revision: 99 }, start(wednesday)])
    const synced = Object.freeze([hold, otherDevice, structuredClone(confirmed)])
    const before = structuredClone({ plan, sessions, synced })
    const result = combinedWeek(plan, sessions, synced)
    expect(result).toStrictEqual({
      summary: {
        planned: 3, completed: 2, partial: 1, remaining: 1, reps: 14, activeMs: 135_000, percent: 67,
        feedback: expect.stringMatching(/más corta y de menor dificultad/),
      },
      rows: [
        { date: plan.monday, status: 'finished', complete: false, recordedReps: 4 },
        { date: '2026-12-30', status: 'finished', complete: true, recordedReps: 0 },
        { date: '2027-01-01', status: 'finished', complete: true, recordedReps: 10 },
      ],
      resultsByDate: new Map([
        [plan.monday, { complete: false, recordedReps: 4, activeMs: 15_000 }],
        ['2026-12-30', { complete: true, recordedReps: 0, activeMs: 60_000 }],
        ['2027-01-01', { complete: true, recordedReps: 10, activeMs: 60_000 }],
      ]),
    })
    expect(combinedWeek({ ...plan, days: [...plan.days].reverse() }, [...sessions].reverse(), [...synced].reverse()))
      .toEqual(result)
    expect({ plan, sessions, synced }).toEqual(before)
    expect(JSON.stringify(result)).not.toMatch(/privad|perfil|demo|lunes|comentario/i)
  })

  it('conserva el estado local más reciente, sin sumar una sesión en curso o pendiente de valoración', () => {
    const prior = complete(monday)
    const closing = { ...tick(start(monday), 60_000), revision: prior.revision + 1 }
    const sessions = [finish(early), closing, prior, act(start(wednesday), { type: 'pause' }, 2000)]
    const { summary, rows, resultsByDate } = combinedWeek(plan, sessions, [])
    expect(rows).toEqual([
      { date: plan.monday, status: 'closing' },
      { date: '2026-12-30', status: 'active' },
      { date: '2027-01-01', status: 'finished', complete: false, recordedReps: 3 },
    ])
    expect(summary).toEqual(localWeek(plan, [finish(early)]))
    expect([...resultsByDate]).toStrictEqual([
      ['2027-01-01', { complete: false, recordedReps: 3, activeMs: 9_000 }],
    ])
    expect(combinedWeek(plan, [start(monday)], []).rows).toEqual([{ date: plan.monday, status: 'active' }])
    expect(combinedWeek(plan, [closing], [confirmed])).toEqual(combinedWeek(plan, [], [confirmed]))
  })

  it('elige la última revisión confirmada y desempata por hora de cierre sin perder una corrección de cero', () => {
    const updated = { ...confirmed, revision: 2, recordedReps: 0, complete: true,
      activeMs: 60_000, feedback: { difficulty: 'Fácil' as const } }
    const earlier = { ...confirmed, revision: 2, endedAtMs: updated.endedAtMs - 1 }
    const old = { ...confirmed, endedAtMs: updated.endedAtMs + 1 }
    for (const synced of [[old, earlier, updated], [updated, old, earlier]]) {
      const result = combinedWeek(plan, [], synced)
      expect(result.rows).toEqual([{ date: plan.monday, status: 'finished', complete: true, recordedReps: 0 }])
      expect([...result.resultsByDate]).toStrictEqual([
        [plan.monday, { complete: true, recordedReps: 0, activeMs: 60_000 }],
      ])
      expect(result.summary).toMatchObject({ completed: 1, partial: 0, activeMs: 60_000, reps: 0, percent: 33 })
      expect(result.summary.feedback).not.toMatch(/tiempo/)
    }
  })

  it('valida titular, identificador y fecha programada antes de sustituir el resultado local', () => {
    const sessions = [complete(monday), complete({ ...monday, id: 'desconocida' }), complete(wednesday)]
    const invalid = [
      { ...confirmed, profileId: 'otro' }, { ...confirmed, workoutId: 'otra-semana' },
      { ...confirmed, scheduledDate: hold.scheduledDate }, { ...confirmed, scheduledDate: '2027-01-04' },
      { ...confirmed, scheduledDate: '2026-12-32' }, { ...hold, workoutId: monday.id },
    ].map(row => ({ ...row, revision: 100 }))
    const original = combinedWeek(plan, sessions, [])
    expect(combinedWeek(plan, sessions, invalid)).toEqual(original)
    expect(combinedWeek(plan, sessions, [confirmed, ...invalid])).toEqual(combinedWeek(plan, sessions, [confirmed]))
    expect(combinedWeek(plan, [{ ...complete(friday), profileId: 'otro' }], invalid).rows).toEqual([])
    const blank = { ...plan, profileId: ' ' }
    expect(combinedWeek(blank, [{ ...sessions[0], profileId: ' ' }], [{ ...confirmed, profileId: ' ' }]).rows).toEqual([])
  })

  it('aísla los cierres por fecha y titular sin copiar notas ni duplicar datos del dispositivo y la cuenta', () => {
    const foreign = { ...confirmed, profileId: 'otro', revision: 50, recordedReps: 99 }
    const local = [complete(monday), { ...complete(friday), profileId: 'otro' }]
    const synced = [foreign, { ...hold, scheduledDate: plan.monday }, confirmed, confirmed]
    const { resultsByDate } = combinedWeek(plan, local, synced)
    expect([...resultsByDate]).toStrictEqual([
      [plan.monday, { complete: false, recordedReps: 4, activeMs: 15_000 }],
    ])
    expect(resultsByDate.get(plan.monday)).not.toBe(confirmed)
    expect(combinedWeek(plan, [], []).resultsByDate.size).toBe(0)
  })

  it('descarta tiempos, revisiones, repeticiones y valoraciones inválidas sin ocultar la sesión del dispositivo', () => {
    const invalid = [
      { revision: 0 }, { revision: 1.5 }, { endedAtMs: NaN }, { endedAtMs: -1 }, { endedAtMs: Number.MAX_SAFE_INTEGER },
      { activeMs: -1 }, { activeMs: Infinity }, { activeMs: 0.5 }, { recordedReps: -1 }, { recordedReps: NaN },
      { recordedReps: 1.1 }, { complete: 1 }, { feedback: null }, { feedback: { difficulty: 'Desconocida' } },
      { feedback: { difficulty: 'Adecuada', shortOnTime: 'sí' } },
    ].map(fields => ({ ...confirmed, ...fields } as WeeklyResult))
    const local = [complete(monday)]
    expect(combinedWeek(plan, local, invalid)).toStrictEqual(combinedWeek(plan, local, []))
  })

  it('usa el día nuevo de una rutina recuperada aunque conserve su ID y se cierre en otra fecha', () => {
    const moved = structuredClone(plan)
    moved.days[1].workout = moved.days[0].workout
    delete moved.days[0].workout
    const updated = { ...confirmed, scheduledDate: moved.days[1].date, endedAtMs: hold.endedAtMs }
    expect(combinedWeek(moved, [], [confirmed]).rows).toEqual([])
    const result = combinedWeek(moved, [start(monday)], [updated])
    expect(result.rows).toEqual([
      { date: '2026-12-29', status: 'finished', complete: false, recordedReps: 4 },
    ])
    expect([...result.resultsByDate.keys()]).toEqual(['2026-12-29'])
  })

  it('los descansos conservan filas locales sin sumar tiempos, repeticiones, metas ni valoraciones', () => {
    const rest = withBreaks(plan, [{ from: plan.monday, through: '2027-01-03' }])
    const local = [complete(monday), start(friday)]
    const result = combinedWeek(rest, local, [confirmed, hold])
    expect(result.summary).toEqual(localWeek(rest, []))
    expect(result.resultsByDate.size).toBe(0)
    expect(result.rows).toEqual([
      { date: plan.monday, status: 'finished', complete: true, recordedReps: 10 },
      { date: '2027-01-01', status: 'active' },
    ])
    const restored = combinedWeek(withBreaks(rest), local, [confirmed, hold])
    expect(restored.summary).toMatchObject({ planned: 3, completed: 1, partial: 1, activeMs: 75_000, reps: 4 })
    expect(restored.rows).toHaveLength(3)
    expect([...restored.resultsByDate.keys()]).toEqual([plan.monday, hold.scheduledDate])
  })

  it('omite asignaciones ambiguas o fuera de semana y cuenta las copias idénticas una sola vez', () => {
    const duplicate = structuredClone(plan)
    duplicate.days[1].workout = monday
    duplicate.days[3].date = hold.scheduledDate
    const local = [complete(monday), complete(wednesday)]
    expect(combinedWeek(duplicate, local, [confirmed, hold]).rows).toEqual([])
    const repeated = { ...plan, days: [...plan.days, plan.days[0]] }
    expect(combinedWeek(repeated, local, [confirmed, hold])).toEqual(combinedWeek(plan, local, [confirmed, hold]))
    for (const date of ['2026-12-32', '2027-01-04']) {
      const invalid = structuredClone(plan)
      invalid.days[0].date = date
      expect(combinedWeek(invalid, [], [{ ...confirmed, scheduledDate: date }]).rows).toEqual([])
    }
  })
})
