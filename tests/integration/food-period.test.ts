import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import { recipeAmounts } from '../../src/food'
import { loadFood, type FoodSource, type FoodState, type ReadyFood } from '../../src/integration/food'
import { example } from '../domain/example'

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()) })
afterEach(() => vi.unstubAllGlobals())

const monday = '2026-12-28'
const next = '2027-01-04'
const january = { type: 'period', period: { month: '2027-01' } } as const
const fortnight = { type: 'period', period: { start: monday, days: 14 } } as const
const week = { type: 'period', period: { start: monday, days: 7 } } as const

function source(mode: FoodSource['mode'] = 'demo', restrictions?: FoodSource['restrictions']): FoodSource {
  const profile = { id: 'p1', name: 'Eva', email: 'eva@example.test' }
  const initial: Snapshot = { profile, revision: 0, step: 0, answers: {} }
  const answers = mode === 'account'
    ? { ...example, diet: 'Vegetariana', allergies: ['Nueces'] }
    : example
  const draft = transition(initial, 0, { type: 'generate', answers }, new Date(2026, 11, 31, 12))
  const snapshot = transition(draft, draft.revision, { type: 'accept' })
  if (mode === 'demo') return { mode, snapshot, restrictions }
  return {
    mode, restrictions,
    view: {
      status: 'active', role: 'member', name: profile.name, email: profile.email, snapshot,
      family: {
        id: 'f1', name: 'Familia', households: [{ id: 'h1', name: 'Casa' }],
        members: [{ id: profile.id, name: profile.name, role: 'member', householdId: 'h1' }],
      },
    },
  }
}

function ready(state: FoodState): ReadyFood {
  if (state.status !== 'ready') throw new Error('Falta confirmar la porción.')
  return state
}

async function start(input: FoodSource) {
  const initial = await loadFood(input)
  return ready(await initial.change({ type: 'portions', portions: 1 }))
}

describe('Porciones y período del menú', () => {
  it('fija la receta al ajustar solo la porción del lunes entre mes, quincena y semana', async () => {
    const input = source()
    const month = ready(await (await start(input)).change(january))
    const breakfast = month.day(next).planned[0]
    expect(breakfast.title).toBe('Casabe con aguacate')
    const edited = ready(await month.change({ type: 'portion', mealId: breakfast.id, portions: 0.75 }))
    const expected = { ...breakfast, portions: 0.75 }
    const two = ready(await edited.change(fortnight))
    expect(two.day(next).planned[0]).toEqual(expected)
    expect(two.draft(breakfast.id).ingredients).toEqual(recipeAmounts(breakfast, 0.75))
    await two.change(week)
    const reloaded = ready(await loadFood(input))
    expect(reloaded.nextWeek().days[0].meals[0]).toEqual(expected)
    expect(ready(await reloaded.change(january)).day(next).planned[0]).toEqual(expected)
  })

  it('respeta restricciones nuevas al recuperar una receta con porción propia', async () => {
    const input = source()
    const month = ready(await (await start(input)).change(january))
    const breakfast = month.day(next).planned[0]
    const edited = ready(await month.change({ type: 'portion', mealId: breakfast.id, portions: 1.5 }))
    await edited.change(fortnight)
    const restricted = ready(await loadFood({ ...input, restrictions: { intolerances: ['casabe'] } }))
    expect(restricted.day(next).planned[0].ingredients).not.toContain('casabe')
    expect(restricted.day(next).planned[0].portions).toBe(1.5)
    expect(ready(await loadFood(input)).day(next).planned[0].title).toBe(breakfast.title)
  })

  it.each([Number.MAX_VALUE, 1e307, Number.MAX_VALUE / 300, Number.MIN_VALUE])(
    'rechaza la base %s antes de guardar si falla una cantidad o el total de compra', async portions => {
      const input = source()
      const initial = await loadFood(input)
      await expect(initial.change({ type: 'portions', portions })).rejects.toThrow(/rango/)
      expect((await loadFood(input)).status).toBe('review')
      // La operación rechazada no debe haber consumido la revisión.
      const valid = ready(await initial.change({ type: 'portions', portions: 1.25 }))
      expect(valid.nextWeek().days[0].meals[0].portions).toBe(1.25)
    },
  )

  it('mantiene operativas las compras y la edición tras rechazar una porción individual extrema', async () => {
    const input = source()
    const state = await start(input)
    const item = state.purchases.general[0]
    const stocked = ready(await state.saveStock({
      householdId: state.plan.profile.householdId,
      purchased: [{ ingredient: item.ingredient, unit: item.unit, quantity: 1 }],
    }))
    const mealId = stocked.day(monday).planned[0].id
    for (const portions of [1e307, Number.MIN_VALUE, NaN, Infinity, 0, -1]) {
      await expect(stocked.change({ type: 'portion', mealId, portions })).rejects.toThrow(/rango/)
    }
    const reloaded = ready(await loadFood(input))
    expect(reloaded.purchases).toEqual(stocked.purchases)
    expect(reloaded.nextWeek()).toEqual(stocked.nextWeek())
    const corrected = ready(await stocked.change({ type: 'portion', mealId, portions: 0.5 }))
    expect(corrected.draft(mealId).portions).toBe(0.5)
  })
})

describe('Restricciones adicionales del perfil', () => {
  it('conserva el descarte permanente al revisar una nueva semana antes de fijar la porción', async () => {
    const input = source()
    if (input.mode !== 'demo') throw new Error('Se esperaba la demo.')
    const state = await start(input)
    const rule = { kind: 'dish', name: 'Huevos con tomate', from: monday, duration: 'permanent' } as const
    await state.change({ type: 'exclude', rule })
    const initial: Snapshot = { profile: input.snapshot.profile, answers: {}, revision: 0, step: 0 }
    const draft = transition(initial, 0, { type: 'generate', answers: example }, new Date(2027, 0, 4, 12))
    const snapshot = transition(draft, draft.revision, { type: 'accept' })
    const review = await loadFood({ mode: 'demo', snapshot, restrictions: { professionalAvoid: ['avena'] } })
    expect(review.status).toBe('review')
    const breakfast = review.plan.agenda.days[0].meals[0]
    expect(breakfast.title).not.toBe(rule.name)
    expect(breakfast.ingredients).not.toContain('avena')
    expect(breakfast.portions).toBeUndefined()
    const confirmed = ready(await review.change({ type: 'portions', portions: 1 }))
    expect(confirmed.day(next).planned[0].title).toBe(breakfast.title)
  })

  it.each(['demo', 'account'] as const)('aplica las restricciones en %s desde la revisión hasta el registro', async mode => {
    const restrictions = { intolerances: ['leche'], professionalAvoid: ['tomate'] }
    const input = source(mode, restrictions)
    const before = structuredClone(input)
    const blocked = ['leche', 'yogur de leche', 'tomate']
    if (mode === 'account') blocked.push('pollo', 'pescado', 'nueces')
    const initial = await loadFood(input)
    expect(initial.status).toBe('review')
    const names = initial.plan.agenda.days.flatMap(day => day.meals.flatMap(meal => meal.ingredients))
    expect(names.filter(name => blocked.includes(name))).toEqual([])
    const state = ready(await initial.change({ type: 'portions', portions: 1 }))
    expect(state.plan.profile).toMatchObject(restrictions)
    const extended = ready(await state.change(january))
    const offers = extended.day(next).planned.flatMap(meal => [meal, ...extended.alternatives(meal.id)])
    const scheduled = extended.nextWeek().days.flatMap(day => day.meals)
    const shopping = extended.purchases.general.map(item => item.ingredient)
    for (const ingredient of blocked) {
      expect([...offers, ...scheduled].flatMap(meal => meal.ingredients)).not.toContain(ingredient)
      expect(shopping).not.toContain(ingredient)
      const draft = extended.draft(extended.day(next).planned[0].id)
      const review = extended.review({
        ...draft, source: 'text', ingredientsVerified: true, estimatedKcal: 100,
        ingredients: recipeAmounts({ ingredients: [ingredient] }, 1),
      })
      expect(review.issues).toContain('restriction')
      await expect(extended.confirm(review, true)).rejects.toThrow(/revisión/)
    }
    expect(ready(await loadFood(input)).diary.entries).toEqual([])
    expect(input).toEqual(before)
  })

  it('rechaza la carga sin alternativas y mantiene intacto el menú guardado', async () => {
    const input = source()
    const previous = await start(input)
    const professionalAvoid = [
      'huevo', 'avena', 'leche', 'casabe', 'nueces', 'plátano verde', 'yuca', 'chía', 'batata', 'yautía', 'harina de maíz',
    ]
    await expect(loadFood({ ...input, restrictions: { professionalAvoid } })).rejects.toThrow(/Sin opciones compatibles/)
    const restored = ready(await loadFood(input))
    expect(restored.plan.menu).toEqual(previous.plan.menu)
    expect(restored.plan.profile.intolerances).toBeUndefined()
    expect(restored.plan.profile.professionalAvoid).toBeUndefined()
  })
})
