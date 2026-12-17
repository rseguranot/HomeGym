import { describe, expect, it } from 'vitest'
import type { Answers, Snapshot } from '../../src/contracts'
import { changeBreak } from '../../src/domain/breaks'
import { generatePlan } from '../../src/domain/plan'
import { PlannerError } from '../../src/domain/questionnaire'
import { recover, recovery, type Recovery } from '../../src/domain/recovery'
import { example } from './example'

const monday = '2026-12-14'
const tuesday = '2026-12-15'
const wednesday = '2026-12-16'
const thursday = '2026-12-17'
const sunday = '2026-12-20'
const early = new Date(2026, 11, 15, 7, 29, 59)

function accepted(changes: Partial<Answers> = {}, date = monday) {
  const profile = { id: 'ana', name: 'Ana', email: 'ana@example.test' }
  const answers = { ...example, days: [0], ...changes }
  const active = generatePlan(profile.id, answers, 4, new Date(date + 'T12:00:00'))
  return { profile, answers, step: 5, revision: 5, active } satisfies Snapshot
}

function pause(state: Snapshot, from: string, through = from) {
  return changeBreak(state, { type: 'trainingBreak', from, through, paused: true })
}

describe('Recuperación de una sesión pendiente', () => {
  it('propone el primer hueco de hoy a la hora de la sesión, incluso si difiere de la habitual', () => {
    const state = accepted()
    const workout = state.active.days[0].workout!
    workout.time = '18:25'
    const before = structuredClone(state)
    const now = new Date(2026, 11, 15, 17)
    const proposal = recovery(state, monday, now)!
    expect(proposal).toEqual({
      type: 'recoverWorkout', workoutId: workout.id, from: monday, to: tuesday, time: '18:25',
    })
    expect(state).toEqual(before)
    const moved = recover(state, state.revision, proposal, now)
    expect(moved.revision).toBe(state.revision + 1)
    expect(moved.answers).toEqual(before.answers)
    expect(moved.active!.revision).toBe(before.active.revision)
    expect(moved.active!.days[0]).not.toHaveProperty('workout')
    expect(moved.active!.days[1].workout).toEqual(workout)
    for (const [i, day] of moved.active!.days.entries()) {
      expect(day.meals).toBe(state.active.days[i].meals)
      if (i > 1) expect(day).toBe(state.active.days[i])
    }
    expect(state).toEqual(before)
    expect(recovery(moved, monday, now)).toBeUndefined()
  })

  it('omite hoy desde el instante exacto de la sesión y nunca ocupa otro entrenamiento', () => {
    const state = accepted({ days: [0, 2] })
    expect(recovery(state, monday, early)?.to).toBe(tuesday)
    expect(recovery(state, monday, new Date(2026, 11, 15, 7, 30))?.to).toBe(thursday)
    expect(recovery(state, monday, new Date(2026, 11, 15, 21))?.to).toBe(thursday)
    expect(recovery(state, monday, new Date(2026, 11, 16, 6))?.to).toBe(thursday)
  })

  it('respeta descansos con y sin sesión pausada, tanto en origen como en destino', () => {
    const state = accepted({ days: [0, 2] })
    const paused = pause(state, tuesday, wednesday)
    const offer = recovery(paused, monday, early)!
    expect(offer.to).toBe(thursday)
    const moved = recover(paused, paused.revision, offer, early)
    expect(moved.trainingBreaks).toEqual(paused.trainingBreaks)
    expect(moved.active!.days[2].pausedWorkout).toEqual(state.active.days[2].workout)
    expect(recovery(pause(state, monday), monday, early)).toBeUndefined()
    expect(recovery(pause(state, tuesday, sunday), monday, early)).toBeUndefined()
  })

  it('solo busca en la semana activa y permite el domingo mientras quede tiempo', () => {
    const state = accepted()
    expect(recovery(state, monday, new Date(2026, 11, 14, 23))).toBeUndefined()
    expect(recovery(state, monday, new Date(2026, 11, 20, 6))?.to).toBe(sunday)
    expect(recovery(state, monday, new Date(2026, 11, 20, 7, 30))).toBeUndefined()
    expect(recovery(state, monday, new Date(2026, 11, 21, 6))).toBeUndefined()
    expect(recovery(state, monday, new Date(NaN))).toBeUndefined()
    expect(recovery(state, '2026-12-07', early)).toBeUndefined()
    expect(recovery(accepted({ days: [0, 1, 2, 3, 4, 5, 6] }), monday, early)).toBeUndefined()
  })

  it('usa fechas locales al cruzar de año y descarta horas inexistentes por el cambio de hora', () => {
    const yearEnd = accepted({ time: '00:05' }, '2026-12-28')
    expect(recovery(yearEnd, '2026-12-28', new Date(2027, 0, 1, 0, 4))?.to).toBe('2027-01-01')
    const spring = accepted({ time: '02:30' }, '2027-03-08')
    const proposal = recovery(spring, '2027-03-08', new Date(2027, 2, 14, 1))
    const exists = new Date(2027, 2, 14, 2, 30).getHours() === 2
    expect(proposal?.to).toBe(exists ? '2027-03-14' : undefined)
  })
})

describe('Separación de los ejercicios de piso', () => {
  it('deja libre el día de origen al comprobar los vecinos', () => {
    const state = accepted({ focusAreas: ['Abdomen'] })
    expect(state.active.days[0].workout!.exercises).toContain('Plancha de rodillas')
    expect(recovery(state, monday, early)?.to).toBe(tuesday)
  })

  it('descarta el día anterior y el posterior a otra sesión de piso', () => {
    const state = accepted({ focusAreas: ['Abdomen'], days: [0, 2] })
    expect(state.active.days[2].workout!.exercises).toContain('Abdominal corto')
    expect(recovery(state, monday, early)?.to).toBe('2026-12-18')
    expect(recovery(pause(state, wednesday), monday, early)?.to).toBe('2026-12-18')
  })

  it('reconoce el puente de glúteos y permite la vecindad de una rutina de pie', () => {
    const state = accepted({ days: [0, 2], focusAreas: ['Glúteos'] })
    expect(state.active.days[0].workout!.exercises).toContain('Puente de glúteos en el piso')
    expect(recovery(state, monday, early)?.to).toBe('2026-12-18')
    state.active.days[2].workout!.exercises = ['Elevación alterna de rodillas']
    expect(recovery(state, monday, early)?.to).toBe(tuesday)
  })
})

describe('Confirmación y concurrencia', () => {
  it('reconoce un reintento del mismo movimiento sin duplicar la sesión ni incrementar la revisión', () => {
    const state = accepted()
    const offer = recovery(state, monday, early)!
    const saved = recover(state, state.revision, offer, early)
    const after = new Date(2026, 11, 15, 9)
    expect(recover(saved, state.revision, offer, after)).toBe(saved)
    expect(recover(saved, saved.revision, offer, after)).toBe(saved)
    expect(saved.active!.days.filter(day => day.workout?.id === offer.workoutId)).toHaveLength(1)
    expect(() => recover(saved, state.revision, { ...offer, to: wednesday }, after)).toThrow(PlannerError)
  })

  it('revalida el primer hueco y rechaza confirmaciones vencidas, manipuladas u obsoletas', () => {
    const state = accepted()
    const offer = recovery(state, monday, early)!
    const changed = pause(state, tuesday)
    expect(() => recover(changed, state.revision, offer, early)).toThrow(/cambió/)
    expect(() => recover(changed, changed.revision, offer, early)).toThrow(PlannerError)
    expect(() => recover(state, state.revision, offer, new Date(2026, 11, 15, 8))).toThrow(PlannerError)
    for (const change of [
      { workoutId: 'otra-rutina' }, { time: '07:31' }, { to: thursday }, { from: '2026-12-07' },
      { to: '2026-12-21' }, { from: tuesday }, { to: '2026-02-30' }, { type: 'otra' },
    ]) {
      const altered = { ...offer, ...change } as Recovery
      expect(() => recover(state, state.revision, altered, early)).toThrow(PlannerError)
    }
  })

  it('no confunde una rutina prevista para mañana con un reintento desde hoy', () => {
    const state = accepted({ days: [2] })
    const session = state.active.days[2].workout!
    const invented: Recovery = {
      type: 'recoverWorkout', from: tuesday, to: wednesday, time: session.time, workoutId: session.id,
    }
    expect(() => recover(state, state.revision, invented, early)).toThrow(PlannerError)
  })

  it('descarta planes ajenos y fechas, horarios o identificadores inválidos', () => {
    const state = accepted({ days: [0, 2] })
    const offer = recovery(state, monday, early)!
    const repeatedDate = structuredClone(state)
    repeatedDate.active.days[6].date = tuesday
    const repeatedId = structuredClone(state)
    repeatedId.active.days[2].workout!.id = offer.workoutId
    const invalidTime = structuredClone(state)
    invalidTime.active.days[0].workout!.time = '7:30'
    for (const invalid of [
      { ...state, active: undefined }, { ...state, profile: { ...state.profile, id: 'juan' } },
      { ...state, active: { ...state.active, monday: tuesday } }, repeatedDate, repeatedId, invalidTime,
    ]) {
      expect(recovery(invalid, monday, early)).toBeUndefined()
      expect(() => recover(invalid, state.revision, offer, early)).toThrow(PlannerError)
    }
  })
})
