// @vitest-environment node
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import { loadFood, type FoodState } from '../../src/integration/food'
import { foodReminderInput } from '../../src/integration/food-reminders'
import { planReminders, reconcileReminders, type ReminderInput } from '../../src/reminders'
import { example } from '../domain/example'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => vi.unstubAllGlobals())

const monday = '2026-12-28'

function ready(state: FoodState) {
  if (state.status !== 'ready') throw new Error('Falta revisar el menú de prueba.')
  return state
}

async function setup(id = 'perfil-a') {
  const initial: Snapshot = {
    profile: { id, name: 'Demo', email: id + '@example.test' },
    answers: {}, step: 0, revision: 0,
  }
  const week = transition(initial, 0, { type: 'generate', answers: example }, new Date(2026, 11, 31, 12))
  const snapshot = transition(week, week.revision, { type: 'accept' })
  const pending = await loadFood({ mode: 'demo', snapshot })
  const food = ready(await pending.change({ type: 'portions', portions: 1 }))
  const input: ReminderInput = {
    snapshot, enabled: true, now: { date: monday, time: '06:00' },
    mealTimes: { Desayuno: '08:00', Cena: '20:00' }, nextWeekReady: true,
  }
  return { input, food, breakfast: food.day(monday).planned[0] }
}

describe('Recordatorios de la semana aceptada con Alimentación', () => {
  it('sustituye el título bajo la misma clave y mantiene el plan y los demás avisos', async () => {
    const { input, food, breakfast } = await setup()
    const original = structuredClone(input)
    const pending = planReminders(input)
    const old = pending.find(item => item.date === monday && item.title === 'Desayuno')!
    expect(old.body).toBe('Huevos con tomate')
    const changed = ready(await food.change({
      type: 'replace', mealId: breakfast.id, title: 'Casabe con aguacate',
    }))
    const menu = structuredClone(changed.plan.menu)
    const adapted = foodReminderInput(input, changed)
    const replacement = { ...old, body: 'Casabe con aguacate' }
    const { cancel, schedule, next } = reconcileReminders(adapted, pending)
    expect(cancel).toEqual([old.key])
    expect(schedule).toEqual([replacement])
    expect(next).toEqual(pending.map(item => item === old ? replacement : item))
    expect(input).toEqual(original)
    expect(changed.plan.menu).toEqual(menu)
  })

  it('cancela por franja al confirmar otro plato y restablece el aviso al eliminarlo', async () => {
    const { input, food, breakfast } = await setup()
    const previous = planReminders(foodReminderInput(input, food))
    const reminder = previous.find(item => item.date === monday && item.title === breakfast.slot)!
    const draft = {
      ...food.draft(breakfast.id), id: 'consumo-manual', title: 'Otro desayuno',
      source: 'text' as const, ingredientsVerified: true, estimatedKcal: 235,
    }
    const review = food.review(draft)
    expect(planReminders(foodReminderInput(input, food))).toEqual(previous)
    const registered = ready(await food.confirm(review, true))
    const confirmed = foodReminderInput(input, registered)
    expect(confirmed.confirmedMeals).toEqual([
      { profileId: 'perfil-a', date: monday, slot: 'Desayuno' },
    ])
    expect(JSON.stringify(confirmed)).not.toMatch(/estimatedKcal|Otro desayuno|consumo-manual/)
    const { cancel, schedule, next } = reconcileReminders(confirmed, previous)
    expect(cancel).toEqual([reminder.key])
    expect(schedule).toEqual([])
    expect(next).toEqual(previous.filter(item => item.key !== reminder.key))

    const deleted = ready(await registered.remove(draft.id))
    // Incluso si la pantalla conserva la lista anterior, manda el diario actualizado.
    const cleared = foodReminderInput({ ...input, confirmedMeals: confirmed.confirmedMeals }, deleted)
    expect(cleared.confirmedMeals).toEqual([])
    expect(reconcileReminders(cleared, next)).toEqual({ cancel: [], schedule: [reminder], next: previous })
    const delivered = foodReminderInput({ ...input, deliveredKeys: [reminder.key] }, deleted)
    expect(planReminders(delivered)).toEqual(next)
  })

  it('limita el menú y el diario de 14 días a la semana aceptada', async () => {
    const { input, food } = await setup()
    const extended = ready(await food.change({ type: 'period', period: { start: monday, days: 14 } }))
    const meal = extended.day('2027-01-04').planned[0]
    const review = extended.review({
      ...extended.draft(meal.id), ingredientsVerified: true, estimatedKcal: 175,
    })
    const recorded = ready(await extended.confirm(review, true))
    const adapted = foodReminderInput(input, recorded)
    expect(adapted.confirmedMeals).toEqual([])
    expect(adapted.snapshot.active!.days).toHaveLength(7)
    expect(planReminders(adapted)).toEqual(planReminders(input))
  })

  it('en un mes parcial solo recuerda comidas revisadas y conserva los entrenamientos y el domingo', async () => {
    const { input, food } = await setup()
    const january = ready(await food.change({ type: 'period', period: { month: '2027-01' } }))
    const alerts = planReminders(foodReminderInput(input, january))
    expect(alerts).toEqual(planReminders(input).filter(item =>
      item.kind !== 'meal' || item.date >= '2027-01-01',
    ))
    expect(alerts.filter(item => item.kind === 'meal')).toHaveLength(6)
  })

  it('respeta las franjas apagadas y al desactivar todo solo cancela las claves del titular', async () => {
    const { input, food } = await setup()
    const other = await setup('perfil-b')
    const pending = planReminders(foodReminderInput(input, food))
    const foreign = planReminders(foodReminderInput(other.input, other.food))
    const noMeals = foodReminderInput({ ...input, mealTimes: undefined }, food)
    expect(planReminders(noMeals)).toEqual(pending.filter(item => item.kind !== 'meal'))
    const off = foodReminderInput({ ...input, enabled: false }, food)
    expect(reconcileReminders(off, [...pending, ...foreign])).toEqual({
      cancel: pending.map(item => item.key).sort(), schedule: [], next: [],
    })
    const noPlan = foodReminderInput({ ...input, snapshot: { profile: input.snapshot.profile } }, food)
    expect(planReminders(noPlan)).toEqual([])
  })

  it('rechaza cruces de perfil, diario, hogar, semana o revisión', async () => {
    const { input, food } = await setup()
    const other = await setup('perfil-b')
    expect(() => foodReminderInput(input, other.food)).toThrow(/perfil/)
    expect(() => foodReminderInput(input, { ...food, diary: other.food.diary })).toThrow(/perfil/)
    const menu = { ...food.plan.menu, householdId: 'otro-hogar' }
    expect(() => foodReminderInput(input, { ...food, plan: { ...food.plan, menu } })).toThrow(/hogar/)
    const active = input.snapshot.active!
    for (const change of [{ monday: '2027-01-04' }, { revision: active.revision + 1 }]) {
      const snapshot = { ...input.snapshot, active: { ...active, ...change } }
      expect(() => foodReminderInput({ ...input, snapshot }, food)).toThrow(/semana/)
    }
  })
})
