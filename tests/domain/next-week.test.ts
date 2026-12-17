import { describe, expect, it } from 'vitest'
import type { Answers, Snapshot } from '../../src/contracts'
import { alternatives, transition } from '../../src/domain/actions'
import { advanceWeek, nextWeek } from '../../src/domain/next-week'
import { PlannerError } from '../../src/domain/questionnaire'
import { example } from './example'

const monday = '2026-12-28'
const destination = '2027-01-04'

function draft(date = monday, changes: Partial<Answers> = {}) {
  const profile = { id: 'ana', name: 'Ana', email: 'ana@example.test' }
  const state: Snapshot = { profile, step: 5, revision: 5, answers: {} }
  return transition(state, state.revision, { type: 'generate', answers: { ...example, ...changes } },
    new Date(date + 'T12:00:00'))
}

function accept(state = draft()) {
  return transition(state, state.revision, { type: 'accept' })
}

function pause(state: Snapshot, from: string, through: string, paused = true) {
  return transition(state, state.revision, { type: 'trainingBreak', from, through, paused })
}

describe('Preparación de la semana siguiente', () => {
  it('prepara y activa la misma semana desde el plan vigente, conservando las preferencias', () => {
    const state = accept(draft(monday, {
      time: '23:45', days: [1, 6], minutes: 15, focusAreas: ['Cintura'],
      limitations: ['Sin ejercicios de piso'], diet: 'Vegana', allergies: ['Leche', 'Gluten'],
    }))
    const before = structuredClone(state)
    const preview = nextWeek(state)
    expect(preview.monday).toBe(destination)
    expect(preview.revision).toBe(state.revision + 1)
    expect(preview.profileId).toBe(state.profile.id)
    expect(preview.days.map(day => day.date)).toEqual([
      '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10',
    ])
    const sessions = preview.days.filter(day => day.workout)
    expect(sessions.map(day => day.date)).toEqual(['2027-01-05', '2027-01-10'])
    for (const day of sessions) {
      expect(day.workout).toMatchObject({ minutes: 15, time: '23:45' })
      expect(day.workout!.exercises.join(' ')).not.toMatch(/piso|plancha|abdominal corto/i)
    }
    expect(preview.reason).toContain('vegana')
    expect(nextWeek(state)).toEqual(preview)
    const result = advanceWeek(state, state.revision, destination)
    expect(result).toEqual({ ...before, revision: before.revision + 1, active: preview })
    expect(state).toEqual(before)
  })

  it.each([
    ['2028-02-21', '2028-02-28', '2028-02-29', '2028-03-05'],
    ['2027-03-08', '2027-03-15', '2027-03-16', '2027-03-21'],
    ['2027-11-01', '2027-11-08', '2027-11-09', '2027-11-14'],
  ])('avanza siete días civiles desde %s', (from, first, second, last) => {
    const preview = nextWeek(accept(draft(from)))
    expect(preview.monday).toBe(first)
    expect(preview.days[0].date).toBe(first)
    expect(preview.days[1].date).toBe(second)
    expect(preview.days[6].date).toBe(last)
  })

  it('conserva las comidas anteriores y genera 35 identificadores nuevos sin repetir ajustes puntuales', () => {
    const original = draft()
    const meal = original.draft!.days[0].meals[0]
    const replacement = alternatives(original, meal)[0]
    const changed = transition(original, original.revision, {
      type: 'replace', mealId: meal.id, title: replacement.title,
    })
    const adjusted = transition(changed, changed.revision, {
      type: 'reschedule', workoutId: changed.draft!.days[0].workout!.id, time: '18:00',
    })
    const state = accept(adjusted)
    const before = structuredClone(state.active)
    const result = advanceWeek(state, state.revision, destination)
    expect(state.active!.days[0].meals[0]).toEqual(replacement)
    expect(state.active!.days[0].workout!.time).toBe('18:00')
    expect(result.active!.days[0].workout!.time).toBe(example.time)
    const all = [...state.active!.days, ...result.active!.days]
    expect(all.every(day => day.meals.length === 5)).toBe(true)
    expect(new Set(all.flatMap(day => day.meals.map(item => item.id))).size).toBe(70)
    result.active!.days[0].meals[0].ingredients.push('Ingrediente de prueba')
    expect(state.active).toEqual(before)
  })

  it('respeta los descansos que cruzan de semana y permite reanudar sin perder el menú', () => {
    const state = pause(accept(), '2027-01-01', '2027-01-06')
    const preview = nextWeek(state)
    const result = advanceWeek(state, state.revision, destination)
    expect(result.trainingBreaks).toEqual(state.trainingBreaks)
    expect(result.active).toEqual(preview)
    expect(preview.days.filter(day => day.pausedWorkout).map(day => day.date)).toEqual([
      '2027-01-04', '2027-01-06',
    ])
    expect(preview.days.filter(day => day.workout).map(day => day.date)).toEqual(['2027-01-08'])
    const resumed = pause(result, destination, destination, false)
    expect(resumed.active!.days[0].workout).toEqual(preview.days[0].pausedWorkout)
    expect(resumed.active!.days.map(day => day.meals)).toEqual(preview.days.map(day => day.meals))
    expect(resumed.active!.revision).toBe(preview.revision)
  })
})

describe('Control de revisión y destino', () => {
  it('al reintentar no avanza dos veces ni deshace descansos posteriores', () => {
    const state = accept()
    const saved = advanceWeek(state, state.revision, destination)
    expect(advanceWeek(saved, state.revision, destination)).toBe(saved)
    expect(advanceWeek(saved, saved.revision, destination)).toBe(saved)
    const paused = pause(saved, destination, '2027-01-11')
    expect(advanceWeek(paused, state.revision, destination)).toBe(paused)
    const later = advanceWeek(paused, paused.revision, '2027-01-11')
    expect(later.active!.days[0].pausedWorkout).toBeDefined()
    expect(() => advanceWeek(later, state.revision, destination)).toThrow(PlannerError)
  })

  it('rechaza una vista previa obsoleta tras un cambio concurrente', () => {
    const state = accept()
    const preview = nextWeek(state)
    const changed = pause(state, destination, destination)
    expect(() => advanceWeek(changed, state.revision, preview.monday)).toThrow(/cambió/)
    expect(nextWeek(changed).days[0].pausedWorkout).toBeDefined()
  })

  it('rechaza revisiones imposibles aunque coincida el destino', () => {
    const state = accept()
    const initial = { ...state, revision: 0, active: { ...state.active!, revision: 0 } }
    for (const expected of [-1, 1, NaN]) {
      expect(() => advanceWeek(initial, expected, monday)).toThrow(PlannerError)
    }
  })

  it.each(['2026-12-21', '2027-01-03', '2027-01-05', '2027-01-11', '2027-02-29', '04/01/2027'])(
    'rechaza el destino %s', date => {
      const state = accept()
      expect(() => advanceWeek(state, state.revision, date)).toThrow(/lunes/)
    },
  )

  it('exige un plan activo del perfil incluso al repetir el mismo destino', () => {
    const pending = draft()
    const state = accept(pending)
    const other = { ...state, profile: { ...state.profile, id: 'juan' } }
    for (const invalid of [pending, other]) {
      expect(() => nextWeek(invalid)).toThrow(PlannerError)
      expect(() => advanceWeek(invalid, invalid.revision, monday)).toThrow(PlannerError)
    }
  })

  it('valida el lunes de origen, las revisiones y las respuestas antes de activar', () => {
    const state = accept()
    for (const invalid of [
      { ...state, active: { ...state.active!, monday: '2026-02-30' } },
      { ...state, active: { ...state.active!, monday: '2026-12-29' } },
      { ...state, active: { ...state.active!, monday: '9999-12-27' } },
      { ...state, revision: state.active!.revision - 1 },
      { ...state, revision: Number.MAX_SAFE_INTEGER },
      { ...state, answers: {} },
      { ...state, answers: { ...state.answers, age: 16, goal: 'Bajar de peso' } },
    ]) {
      expect(() => nextWeek(invalid)).toThrow(PlannerError)
      expect(() => advanceWeek(invalid, invalid.revision, destination)).toThrow(PlannerError)
    }
  })
})
