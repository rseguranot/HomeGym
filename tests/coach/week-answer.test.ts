import { expect, it } from 'vitest'
import { diaryLine, syncedWeekAnswer } from '../../src/coach/week-answer'
import { generatePlan } from '../../src/domain/plan'
import type { WeeklyResult } from '../../src/contracts/workout'
import type { ConfirmedMeal } from '../../src/food/diary'
import { example } from '../domain/example'

const plan = generatePlan('ana', example, 1)
const diary = { profileId: 'ana', revision: 1, entries: [] }
const first = plan.days[0]
const meal: ConfirmedMeal = { id: 'a', profileId: 'ana', date: first.date, slot: first.meals[0].slot,
  title: 'Avena', source: 'menu', ingredients: [], ingredientsVerified: true, portions: 1, estimatedKcal: 70 }

it('cuenta una vez cada turno previsto y descarta fechas ajenas', () => {
  expect(diaryLine(plan, { ...diary, entries: [meal, { ...meal, id: 'b' },
    { ...meal, id: 'c', date: '2001-01-01' }] })).toBe('1 de 35 comidas registradas')
  expect(diaryLine(plan, { ...diary, entries: [{ ...meal, profileId: 'otro' }] })).toMatch(/No se pudo/)
})

it('combina cierres sin duplicados y no atribuye resultados ajenos', () => {
  const rows: WeeklyResult[] = plan.days.filter(day => day.workout).map(day => ({
    profileId: 'ana', scheduledDate: day.date, workoutId: day.workout!.id, complete: false,
    revision: 1, endedAtMs: Date.now(), recordedReps: 10, activeMs: 60000,
    feedback: { difficulty: 'Adecuada', shortOnTime: true, feeling: 'Nota privada' },
  }))
  const answer = syncedWeekAnswer(plan, diary, 20, [rows[0], rows[1],
    { ...rows[0], revision: 2, complete: true }, { ...rows[2], profileId: 'otro' }])
  expect(answer).toContain('1 de 3 sesiones completadas, 1 sesión parcial, 1 sesión sin cierre')
  expect(answer).toContain('2 min 0 s con descansos y 20 repeticiones')
  expect(answer).toContain('15 minutos')
  expect(answer).not.toContain('Nota privada')
})
