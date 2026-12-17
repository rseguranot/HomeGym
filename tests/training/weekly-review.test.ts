import { describe, expect, it } from 'vitest'
import type { Plan, Workout } from '../../src/contracts'
import type { WeeklyFeedback } from '../../src/contracts/workout'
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
      expect(review).not.toHaveProperty('gentle')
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
    expect(review).not.toHaveProperty('gentle')
    expect(review.message).toContain('1 de las 3 sesiones')
    expect(review.message).toContain('una sesión parcial')
    expect(review.message).not.toContain(note)
    expect(weeklyReview(plan, [both, duplicate, finish(wednesday, hard)], 30)).toEqual({
      message: expect.stringMatching(/2 sesiones.*tiempo.*muy difícil/), suggested: 20,
    })
  })

  it('propone menos minutos si faltó tiempo y conserva horarios y comentarios', () => {
    const rows = Object.freeze([finish(monday, short, true), finish(wednesday, short, true)])
    const before = structuredClone({ plan, rows })
    const review = weeklyReview(plan, rows, 20)
    expect(review.suggested).toBe(15)
    expect(review).not.toHaveProperty('gentle')
    expect(review.message).toContain('te faltó tiempo')
    expect(review.message).not.toMatch(/difícil|dificultad|08:00|privado/)
    expect({ plan, rows }).toEqual(before)
  })

  it.each([10, 20, 60])('propone más descanso con los mismos %i minutos si solo hubo dificultad', minutes => {
    const rows = [finish(monday), finish(wednesday, hard, true), finish(friday, { ...hard, shortOnTime: false })]
    const review = weeklyReview(plan, rows, minutes)
    expect(review.gentle).toBe(true)
    expect(review).not.toHaveProperty('suggested')
    expect(review.message).toMatch(/2 sesiones.*muy difícil.*más descanso.*misma duración/)
    expect(review.message).not.toMatch(/tiempo|privado|08:00/)
  })

  it('conserva la reducción si una tercera sesión indica falta de tiempo', () => {
    const rows = [finish(monday, hard), finish(wednesday, hard), finish(friday, short)]
    expect(weeklyReview(plan, rows, 30)).toEqual({
      message: expect.stringMatching(/3 sesiones.*tiempo.*muy difícil/), suggested: 20,
    })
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
      const expected = { message: expect.stringContaining('Completaste 2 de las 3 sesiones') }
      expect(weeklyReview(plan, [older, update, other], 30)).toEqual(expected)
      expect(weeklyReview(plan, [update, older, other], 30)).toEqual(expected)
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

describe('Valoraciones semanales de otros dispositivos', () => {
  const remote: WeeklyFeedback = {
    profileId: plan.profileId, workoutId: monday.id, scheduledDate: '2026-06-01',
    revision: 1, endedAtMs: Date.parse('2026-06-01T08:20:00-04:00'),
    complete: false, feedback: { difficulty: 'Adecuada', shortOnTime: true },
  }
  const other: WeeklyFeedback = {
    ...remote, workoutId: wednesday.id, scheduledDate: '2026-06-03',
    endedAtMs: Date.parse('2026-06-03T08:20:00-04:00'), complete: true, feedback: hard,
  }

  it('combina cierres parciales y completos del servidor sin solicitar notas ni duplicar motivos', () => {
    const rows = Object.freeze([remote, other, structuredClone(remote)])
    const before = structuredClone(rows)
    const result = weeklyReview(plan, [], 20, rows)
    expect(result.suggested).toBe(15)
    expect(result.message).toMatch(/2 sesiones.*tiempo.*muy difícil/)
    expect(rows).toEqual(before)
    const extra = { ...remote, feedback: { ...remote.feedback, feeling: note } }
    expect(weeklyReview(plan, [], 20, [extra, extra])).toEqual({ message: 'Registraste una sesión parcial.' })
  })

  it('usa la valoración confirmada para elegir entre más descanso y menos minutos', () => {
    const local = [finish(monday, short), finish(wednesday, hard)]
    const confirmed = { ...remote, feedback: hard }
    expect(weeklyReview(plan, local, 30, [confirmed, confirmed])).toEqual({
      gentle: true, message: expect.stringMatching(/2 sesiones.*muy difícil.*más descanso/),
    })
    expect(weeklyReview(plan, [finish(monday, hard)], 30, [remote, other])).toEqual({
      suggested: 20, message: expect.stringMatching(/2 sesiones.*tiempo.*muy difícil/),
    })
  })

  it('sustituye el cierre local completo por el parcial confirmado aunque la revisión local sea mayor', () => {
    const local = [{ ...finish(monday, hard), revision: 99 }, finish(wednesday, short, true)]
    const confirmed = { ...remote, feedback: { difficulty: 'Adecuada' as const } }
    expect(weeklyReview(plan, local, 30).suggested).toBe(20)
    expect(weeklyReview(plan, local, 30, [confirmed])).toEqual({ message: 'Registraste 2 sesiones parciales.' })
    expect(weeklyReview(plan, local, 30, [])).toEqual(weeklyReview(plan, local, 30))
  })

  it('sustituye la valoración local y conserva los cierres de otras rutinas sin sincronizar', () => {
    const local = [finish(monday, short), finish(wednesday, {}, true)]
    const result = weeklyReview(plan, local, 45, [other, structuredClone(other)])
    expect(result.suggested).toBe(30)
    expect(result.message).toContain('2 sesiones')
    expect(result.message).not.toContain(note)
    expect(weeklyReview(plan, [local[1]], 45, [other])).toEqual({
      message: expect.stringContaining('Completaste 1 de las 3 sesiones'),
    })
  })

  it('resuelve duplicados del servidor por revisión y luego por hora de cierre, en cualquier orden', () => {
    for (const change of [{ revision: 2 }, { endedAtMs: remote.endedAtMs + 1 }]) {
      const final = { ...remote, ...change, complete: true, feedback: { difficulty: 'Fácil' as const } }
      for (const rows of [[remote, final, other], [other, final, remote]]) {
        expect(weeklyReview(plan, [], 30, rows)).toEqual({
          message: expect.stringContaining('Completaste 2 de las 3 sesiones'),
        })
      }
    }
  })

  it('descarta registros ajenos, fechas de otra rutina o semana y cierres inválidos sin ocultar el local', () => {
    const local = [finish(monday), finish(wednesday, hard)]
    const invalid = [
      { ...remote, profileId: 'p10' }, { ...remote, workoutId: 'ausente' },
      { ...remote, scheduledDate: other.scheduledDate }, { ...remote, scheduledDate: '2026-06-08' },
      { ...remote, scheduledDate: '2026-06-31' }, { ...remote, revision: 0 }, { ...remote, endedAtMs: NaN },
    ]
    expect(weeklyReview(plan, local, 45, invalid)).toEqual(weeklyReview(plan, local, 45))
  })

  it('valida la fecha en el plan al recuperar una rutina y la excluye durante un descanso', () => {
    const moved = structuredClone(plan)
    moved.days[1].workout = moved.days[0].workout
    delete moved.days[0].workout
    const recovered = { ...remote, scheduledDate: moved.days[1].date }
    expect(weeklyReview(moved, [], 20, [remote])).toEqual(weeklyReview(moved, [], 20))
    expect(weeklyReview(moved, [], 20, [recovered, other]).suggested).toBe(15)
    const rest = withBreaks(moved, [{ from: recovered.scheduledDate, through: recovered.scheduledDate }])
    expect(weeklyReview(rest, [], 20, [recovered, other])).toEqual({
      message: expect.stringContaining('Completaste 1 de las 2 sesiones'),
    })
  })

  it.each(['2026-06-31', '2026-06-08'])('rechaza el día %s aunque el registro repita la fecha errónea del plan', date => {
    const changed = structuredClone(plan)
    changed.days[0].date = date
    expect(weeklyReview(changed, [], 20, [{ ...remote, scheduledDate: date }])).toEqual(weeklyReview(changed, [], 20))
  })

  it('no atribuye datos sin titular o con fechas o identificadores ambiguos en el plan', () => {
    const anonymous = { ...plan, profileId: '' }
    const rows = [remote, other].map(row => ({ ...row, profileId: '' }))
    expect(weeklyReview(anonymous, [], 20, rows)).toEqual(weeklyReview(anonymous, [], 20))
    const duplicate = structuredClone(plan)
    duplicate.days[1].workout = monday
    duplicate.days[3].date = other.scheduledDate
    expect(weeklyReview(duplicate, [], 20, [remote, other])).toEqual(weeklyReview(duplicate, [], 20))
  })
})
