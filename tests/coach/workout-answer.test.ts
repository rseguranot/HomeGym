import { expect, it } from 'vitest'
import { dailyProgress, workoutAnswer } from '../../src/coach/workout-answer'
import { requestedDate } from '../../src/coach/plan-date'
import { generatePlan } from '../../src/domain/plan'
import { planSession, startSession, stepSession } from '../../src/training'
import { example } from '../domain/example'

const plan = generatePlan('ana', example, 1, new Date(2026, 11, 28, 12))
const date = plan.monday
const workout = { ...plan.days[0].workout!, minutes: 1, exercises: ['Media sentadilla'] }
const session = startSession(plan.profileId, planSession(workout, example), 0)

it('separa una consulta histórica de una pregunta por el horario', () => {
  expect(dailyProgress('¿Cómo me fue el miércoles?')).toBe(true)
  expect(dailyProgress('¿Cómo voy esta semana?')).toBe(false)
  expect(requestedDate('¿Cómo me fue ayer?', plan, '2027-01-01')).toBe('2026-12-31')
  expect(workoutAnswer(plan, date, [], [], { history: true })).toContain('No hay un cierre')
  expect(workoutAnswer(plan, date, [], [])).toContain(workout.time)
  expect(workoutAnswer(plan, '2027-01-04', [], [])).toContain('fuera de tu semana')
  expect(workoutAnswer(plan, '2026-12-29', [], [])).toContain('descanso')
})

it('un cierre conserva la corrección y la privacidad en cada etapa', () => {
  expect(workoutAnswer(plan, date, [session], [])).toContain('sesión está abierta')
  const corrected = stepSession(session, { type: 'command', source: 'touch', atMs: 30000,
    id: 'corregir', command: { type: 'correct', reps: 7 } }).session
  const closing = stepSession(corrected, { type: 'tick', atMs: 60000 }).session
  expect(workoutAnswer(plan, date, [closing], [])).toContain('valoración')
  const done = stepSession(closing, { type: 'command', source: 'touch', atMs: 61000,
    id: 'cerrar', command: { type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: 'Nota privada' } } }).session
  const reply = workoutAnswer(plan, date, [done], [])
  expect(reply).toContain('Sesión completada · 7 repeticiones · 1 min 0 s')
  expect(reply).not.toMatch(/Nota privada|Empiezas con/)
  expect(workoutAnswer(plan, date, [{ ...done, profileId: 'otro' }], [])).not.toContain('7 repeticiones')
})
