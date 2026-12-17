import { describe, expect, it } from 'vitest'
import type { Plan, Workout } from '../../src/contracts'
import { withBreaks } from '../../src/domain/breaks'
import { planSession, startSession, stepSession, type Command, type Feedback, type Session } from '../../src/training'
import { weeklyReview } from '../../src/training/weekly-review'
import { example } from '../domain/example'

const monday: Workout = {
  id: 'lunes', title: 'Prueba', minutes: 20, time: '08:00', exercises: ['Media sentadilla'],
}
const wednesday = { ...monday, id: 'miércoles', exercises: ['Plancha de rodillas'] }
const friday = { ...monday, id: 'viernes' }
const plan: Plan = {
  profileId: 'p1', monday: '2026-06-01', reason: 'Ejemplo', revision: 1,
  days: [
    { date: '2026-06-01', workout: monday, meals: [] },
    { date: '2026-06-02', meals: [] },
    { date: '2026-06-03', workout: wednesday, meals: [] },
    { date: '2026-06-04', meals: [] },
    { date: '2026-06-05', workout: friday, meals: [] },
    { date: '2026-06-06', meals: [] },
    { date: '2026-06-07', meals: [] },
  ],
}
const short = { shortOnTime: true }
const hard = { difficulty: 'Muy difícil' } as const
const note = 'Comentario privado de prueba'

function command(session: Session, action: Command, atMs: number) {
  return stepSession(session, {
    type: 'command', source: 'touch', id: String(session.revision), atMs, command: action,
  }).session
}

function finish(workout: Workout, feedback: Partial<Feedback> = {}, partial = false) {
  const start = startSession(plan.profileId, planSession(workout, example), 0)
  const closing = partial
    ? command(command(start, { type: 'finish' }, 8_000), { type: 'confirm' }, 9_000)
    : stepSession(start, { type: 'tick', atMs: start.plan.durationMs }).session
  return command(closing, {
    type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: note, ...feedback },
  }, closing.atMs + 1)
}

describe('Revisión del entrenamiento semanal', () => {
  it.each([[10, undefined], [15, 10], [20, 15], [30, 20], [45, 30], [60, 45]] as const)(
    'propone un solo escalón por debajo de %i minutos cuando existe', (minutes, expected) => {
      const review = weeklyReview(plan, [finish(monday, short, true), finish(wednesday, hard)], minutes)
      expect(review.suggested).toBe(expected)
      expect(review.message).toMatch(/2 sesiones.*tiempo.*muy difícil/)
      if (expected) expect(review.message).toContain(expected + ' minutos')
      else expect(review).not.toHaveProperty('suggested')
      expect(review.message).not.toContain(note)
    },
  )

  it('cuenta una sola vez una sesión con ambos motivos, aunque llegue duplicada', () => {
    const both = finish(monday, { ...short, ...hard }, true)
    const duplicate = structuredClone(both)
    const review = weeklyReview(plan, [both, duplicate, finish(friday)], 30)
    expect(review.suggested).toBeUndefined()
    expect(review.message).toContain('1 de las 3 sesiones')
    expect(review.message).toContain('una sesión parcial')
    expect(review.message).not.toContain(note)
    expect(weeklyReview(plan, [both, duplicate, finish(wednesday, hard)], 30).message).toContain('2 sesiones')
  })

  it('explica el motivo indicado sin atribuir el otro ni modificar horarios o comentarios', () => {
    const rows = Object.freeze([finish(monday, short, true), finish(wednesday, short, true)])
    const before = structuredClone({ plan, rows })
    const review = weeklyReview(plan, rows, 20)
    expect(review.suggested).toBe(15)
    expect(review.message).toContain('te faltó tiempo')
    expect(review.message).not.toMatch(/difícil|dificultad|08:00|privado/)
    expect({ plan, rows }).toEqual(before)
    const difficult = weeklyReview(plan, [finish(wednesday, hard), finish(friday, hard)], 20)
    expect(difficult.suggested).toBe(15)
    expect(difficult.message).toContain('muy difícil')
    expect(difficult.message).not.toMatch(/tiempo|privado/)
  })

  it('aísla el perfil, la semana y los cierres con valoración', () => {
    const foreign = { ...finish(wednesday, hard), profileId: 'p10' }
    const otherWeek = finish({ ...monday, id: 'semana-anterior' }, short)
    const active = startSession(plan.profileId, planSession(friday, example), 0)
    const closing = stepSession(active, { type: 'tick', atMs: active.plan.durationMs }).session
    const rows = [foreign, otherWeek, active, closing]
    expect(weeklyReview(plan, rows, 45)).toEqual(weeklyReview(plan, [], 45))
    expect(weeklyReview(plan, [finish(monday, short), ...rows], 45).suggested).toBeUndefined()
  })

  it('respeta la última revisión y desempata por la hora del evento en cualquier orden', () => {
    const older = finish(monday, hard)
    const newer = finish(monday)
    const other = finish(wednesday, hard)
    for (const update of [{ ...newer, revision: newer.revision + 1 }, { ...newer, atMs: newer.atMs + 1 }]) {
      expect(weeklyReview(plan, [older, update, other], 30).suggested).toBeUndefined()
      expect(weeklyReview(plan, [update, older, other], 30).suggested).toBeUndefined()
    }
  })

  it('excluye los descansos del total y de los motivos aunque tengan una sesión guardada', () => {
    const sessions = [finish(monday, short), finish(wednesday, hard), finish(friday)]
    const rest = withBreaks(plan, [{ from: '2026-06-03', through: '2026-06-03' }])
    expect(weeklyReview(rest, sessions, 30)).toEqual({ message: expect.stringContaining('Completaste las 2 sesiones') })
    const weekOff = withBreaks(plan, [{ from: plan.monday, through: '2026-06-07' }])
    expect(weeklyReview(weekOff, sessions, 30)).toEqual({ message: expect.stringContaining('no tienes entrenamientos') })
  })

  it('no infiere motivos por ausencias, comentarios ni cierres anticipados', () => {
    const partial = finish(monday, { feeling: 'Muy difícil, me faltó tiempo' }, true)
    const review = weeklyReview(plan, [partial, finish(wednesday, {}, true)], 20)
    expect(review).toEqual({ message: 'Registraste 2 sesiones parciales.' })
    expect(weeklyReview(plan, [], 20)).toEqual({ message: expect.stringContaining('no hay valoraciones') })
  })
})
