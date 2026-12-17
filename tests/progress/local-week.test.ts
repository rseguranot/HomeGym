import { describe, expect, it } from 'vitest'
import type { Plan, Workout } from '../../src/contracts'
import { withBreaks } from '../../src/domain/breaks'
import { localWeek } from '../../src/progress/local-week'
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
