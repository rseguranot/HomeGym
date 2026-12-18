import { describe, it, expect } from 'vitest'
import { parseCommand } from '../../server/commands'
import type { Snapshot } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import { pausedOn, withBreaks } from '../../src/domain/breaks'
import { generatePlan } from '../../src/domain/plan'
import { prepareWorkout } from '../../src/integration/prepare'
import { reconcileReminders, planReminders } from '../../src/reminders'
import { buildFoodPlan } from '../../src/integration/food-plan'
import { dailyMeals, mealAlternatives } from '../../src/domain/menu'
import { dishPhotos } from '../../src/ui/DishPhoto'
import { example } from '../domain/example'

const from = '2028-02-28'
const through = '2028-03-01'
const now = { date: from, time: '00:00' }
const initial: Snapshot = {
  profile: { id: 'demo', email: 'demo@example.test', name: 'Demo' }, answers: {}, step: 0, revision: 0,
}
const draft = transition(initial, 0, { type: 'generate', answers: example }, new Date(2028, 1, 28, 12))
const accepted = transition(draft, 1, { type: 'accept' })
function change(s: Snapshot, first = from, last = through, paused = true) {
  return transition(s, s.revision, { type: 'trainingBreak', from: first, through: last, paused })
}

describe('Descansos programados', () => {
  it('conserva comidas, horario y revisión del menú y elimina solo los avisos de entrenamiento del intervalo', () => {
    const before = structuredClone(accepted)
    const input = { enabled: true, now, snapshot: accepted, mealTimes: { Desayuno: '08:00' } }
    const next = change(accepted)
    expect(accepted).toEqual(before)
    expect(next.active!.days.filter(d => d.workout).map(d => d.date)).toEqual(['2028-03-03'])
    expect(next.active!.revision).toBe(accepted.active!.revision)
    expect(next.answers).toEqual(accepted.answers)
    expect(next.active!.days.map(d => d.meals)).toEqual(accepted.active!.days.map(d => d.meals))
    expect(() => prepareWorkout(next, 'demo', from)).toThrow(/descanso/)
    const reminders = reconcileReminders({ ...input, snapshot: next }, planReminders(input))
    expect(reminders.cancel).toHaveLength(2)
    expect(reminders.next.filter(item => item.kind === 'meal')).toHaveLength(7)
    expect(change(next)).toBe(next)
    expect(change(next, from, through, false).active).toEqual(accepted.active)
  })

  it('une períodos, separa un día intermedio y aplica futuras excepciones sin tocar la semana actual', () => {
    const first = change(accepted, '2028-12-30', '2029-01-02')
    expect(first.active).toBe(accepted.active)
    const merged = change(first, '2028-12-27', '2028-12-29')
    expect(merged.trainingBreaks).toEqual([{ from: '2028-12-27', through: '2029-01-02' }])
    const split = change(merged, '2028-12-29', '2028-12-29', false)
    expect(split.trainingBreaks).toHaveLength(2)
    expect(pausedOn(split.trainingBreaks, '2028-12-29')).toBe(false)
    const later = generatePlan('demo', example, 4, new Date(2029, 0, 1, 12))
    const plan = withBreaks(later, split.trainingBreaks)
    expect(plan.days[0].workout).toBeUndefined()
    expect(plan.days[2].workout).toEqual(later.days[2].workout)
  })

  it('rechaza fechas imposibles, rangos invertidos, perfiles ajenos y ediciones obsoletas', () => {
    expect(() => change(draft)).toThrow()
    expect(() => change(accepted, '2028-02-30')).toThrow()
    expect(() => change(accepted, through, from)).toThrow()
    expect(() => change({ ...accepted, profile: { ...accepted.profile, id: 'otro' } })).toThrow()
    const action = { type: 'trainingBreak', from, through, paused: true } as const
    expect(() => transition(change(accepted), accepted.revision, action)).toThrow(/pestaña/)
    const command = { type: 'planner', revision: 2, action }
    expect(parseCommand(JSON.stringify(command))).toMatchObject(command)
    expect(() => parseCommand(JSON.stringify({ ...command, action: { ...action, profileId: 'otro' } }))).toThrow()
  })
})

it('asigna fotos por título y respeta exclusiones personales en las alternativas y el menú ampliado', () => {
  expect(dishPhotos.get('Avena con manzana')).not.toBe(dishPhotos.get('Quinua con manzana'))
  expect(['Piña', 'Sandía', 'Piña con hierbabuena', 'Sandía con menta'].map(title => dishPhotos.get(title)))
    .toEqual([61, 62, 11, 19])
  for (const meal of dailyMeals(example, 'day', 0)) {
    for (const dish of [meal, ...mealAlternatives(example, meal)]) expect(dishPhotos.has(dish.title), dish.title).toBe(true)
  }
  const dislikedFoods = ['tomate', 'lechosa', 'yuca']
  const answers = { ...example, dislikedFoods }
  const first = transition(initial, 0, { type: 'generate', answers }, new Date(2028, 1, 28, 12))
  expect(() => transition(first, 1, {
    type: 'replace', mealId: first.draft!.days[0].meals[0].id, title: 'Casabe con aguacate',
  })).toThrow(/compatible/)
  const snapshot = transition(first, 1, { type: 'accept' })
  const food = buildFoodPlan({ mode: 'demo', snapshot }, {
    portions: 1, period: { start: from, days: 14 }, changes: {},
  }, [])
  expect(food.status).toBe('ready')
  const names = food.menu!.days.flatMap(d => d.dishes.flatMap(item => item.ingredients))
  for (const name of [...dislikedFoods, 'casabe']) expect(names).not.toContain(name)
})
