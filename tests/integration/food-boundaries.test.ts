import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import { recipeAmounts } from '../../src/food'
import { loadFood, type FoodSource, type FoodState, type ReadyFood } from '../../src/integration/food'
import { example } from '../domain/example'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
})
afterEach(() => vi.unstubAllGlobals())

const monday = '2028-02-28'
const leap = '2028-02-29'
const sunday = '2028-03-05'
const next = '2028-03-06'

function account({ householdId = 'norte', diet = 'Variada', allergies = ['Ninguna'], year = 2028 } = {}) {
  const profile = { id: 'p1', name: 'Eva', email: 'eva@example.test' }
  const initial: Snapshot = { profile, revision: 0, step: 0, answers: {} }
  // El último día de febrero a mediodía local, sin interpretar una fecha civil como UTC.
  const draft = transition(initial, 0, {
    type: 'generate', answers: { ...example, diet, allergies },
  }, new Date(year, 2, 0, 12))
  const snapshot = transition(draft, draft.revision, { type: 'accept' })
  return {
    mode: 'account',
    view: {
      status: 'active', role: 'member', email: profile.email, name: profile.name, snapshot,
      family: {
        id: 'familia', name: 'Familia ficticia',
        households: [{ id: 'norte', name: 'Norte' }, { id: 'sur', name: 'Sur' }],
        members: [{ id: profile.id, name: profile.name, role: 'member', householdId }],
      },
    },
  } satisfies FoodSource
}

function ready(state: FoodState): ReadyFood {
  if (state.status !== 'ready') throw new Error('Falta confirmar las porciones.')
  return state
}

async function start(source: FoodSource, portions = 1) {
  const state = await loadFood(source)
  expect(state.status).toBe('review')
  return ready(await state.change({ type: 'portions', portions }))
}

function offers(state: ReadyFood, date: string) {
  return state.day(date).planned.flatMap(meal => [meal, ...state.alternatives(meal.id)])
}

describe('Cambio de hogar en el plan aceptado', () => {
  it('mantiene las preferencias personales y separa los platos y las porciones de cada hogar', async () => {
    const north = account()
    const first = await start(north, 1.5)
    const breakfast = first.day(monday).planned[0]
    const edited = ready(await first.change({ type: 'replace', mealId: breakfast.id, title: 'Chía con mango' }))
    const rule = { kind: 'ingredient', name: 'tomate', from: leap, duration: 'permanent' } as const
    const previous = ready(await edited.change({ type: 'exclude', rule }))
    const south = account({ householdId: 'sur' })
    const moved = await start(south, 0.75)
    expect(moved.day(monday).planned[0]).toMatchObject({ ...breakfast, portions: 0.75 })
    expect(moved.plan.exclusions).toEqual([rule])
    expect(offers(moved, leap).flatMap(item => item.ingredients)).not.toContain('tomate')
    await expect(previous.change({ type: 'allow', rule })).rejects.toThrow(/cambió/)
    await moved.change({ type: 'replace', mealId: breakfast.id, title: 'Quinua con manzana' })
    const returned = ready(await loadFood(north))
    expect(returned.day(monday).planned[0]).toMatchObject({ title: 'Chía con mango', portions: 1.5 })
    expect(returned.plan.exclusions).toEqual([rule])
  })

  it('rechaza una mudanza a un hogar inexistente o dos membresías para el mismo titular', async () => {
    const source = account()
    await start(source)
    await expect(loadFood(account({ householdId: 'ausente' }))).rejects.toThrow(/hogar/)
    const { members } = source.view.family
    members.push({ ...members[0], householdId: 'sur' })
    await expect(loadFood(source)).rejects.toThrow(/hogar/)
  })
})

describe('Calendario civil y vencimiento de exclusiones', () => {
  it.each([
    { year: 2027, days: 28, firstWeek: '2027-02-01', lastWeek: '2027-02-22' },
    { year: 2028, days: 29, firstWeek: '2028-01-31', lastWeek: '2028-02-28' },
    { year: 2100, days: 28, firstWeek: '2100-02-01', lastWeek: '2100-02-22' },
  ])('vincula los turnos y las compras de febrero de $year con sus semanas civiles', async ({
    year, days, firstWeek, lastWeek,
  }) => {
    const source = account({ year })
    const state = await start(source)
    const month = year + '-02'
    await state.change({ type: 'period', period: { month } })
    const february = ready(await loadFood(source))
    const dates = Array.from({ length: days }, (_, i) => month + '-' + String(i + 1).padStart(2, '0'))
    expect(february.plan.menu.days.map(day => day.date)).toEqual(dates)
    const ids = dates.flatMap(date => february.day(date).planned.map(meal => meal.id))
    expect(new Set(ids).size).toBe(days * 5)
    const weeks = february.purchases.freshWeeks
    expect(weeks).toHaveLength(days === 29 ? 5 : 4)
    expect(weeks[0].monday).toBe(firstWeek)
    expect(weeks.at(-1)?.monday).toBe(lastWeek)
    expect(() => february.day(year + '-03-01')).toThrow(/fecha/)
    if (days === 28) expect(() => february.day(month + '-29')).toThrow(/fecha/)
  })

  it('asigna al 29 su consumo y mantiene la pausa de febrero hasta el domingo de marzo', async () => {
    const source = account()
    const state = await start(source)
    const february = ready(await state.change({ type: 'period', period: { month: '2028-02' } }))
    const draft = february.draft(february.day(leap).planned[0].id)
    const reviewed = february.review({ ...draft, ingredientsVerified: true, estimatedKcal: 210 })
    const saved = ready(await february.confirm(reviewed, true))
    const rule = { kind: 'ingredient', name: 'maíz', from: leap, duration: 'week' } as const
    const paused = ready(await saved.change({ type: 'exclude', rule }))
    const corn = (food: ReadyFood, date: string) => offers(food, date).flatMap(item => item.ingredients)
      .filter(name => ['maíz', 'tortilla de maíz', 'choclo'].includes(name))
    expect(corn(paused, monday)).toContain('maíz')
    expect(corn(paused, leap)).toEqual([])
    await paused.change({ type: 'period', period: { month: '2028-03' } })
    const march = ready(await loadFood(source))
    // El 29 todavía pertenece al plan semanal, pero ya no al período editable.
    await expect(march.change({ type: 'exclude', rule: { ...rule, name: 'tomate' } }))
      .rejects.toThrow(/fecha del menú/)
    expect(ready(await loadFood(source)).plan.exclusions).toEqual([rule])
    expect(march.day('2028-03-01').estimatedKcal).toBe(0)
    expect(march.purchases.freshWeeks[0].monday).toBe(monday)
    for (const date of ['2028-03-01', sunday]) expect(corn(march, date)).toEqual([])
    expect(corn(march, next)).toEqual(expect.arrayContaining(['maíz', 'choclo', 'tortilla de maíz']))
    const fortnight = ready(await march.change({ type: 'period', period: { start: monday, days: 14 } }))
    expect(fortnight.day(leap)).toMatchObject({ estimatedKcal: 210, entries: [{ id: draft.id }] })
    expect(fortnight.plan.menu.days.at(-1)?.date).toBe('2028-03-12')
    expect(fortnight.purchases.freshWeeks.map(week => week.monday)).toEqual([monday, next])
  })

  it('al quitar un descarte permanente conserva la pausa del mismo plato solo por el domingo', async () => {
    const source = account()
    const state = await start(source)
    const march = ready(await state.change({ type: 'period', period: { month: '2028-03' } }))
    const pause = { kind: 'dish', name: 'Huevos con tomate', from: sunday, duration: 'week' } as const
    const permanent = { ...pause, duration: 'permanent' } as const
    const once = ready(await march.change({ type: 'exclude', rule: pause }))
    const both = ready(await once.change({ type: 'exclude', rule: permanent }))
    const titles = (food: ReadyFood, date: string) => offers(food, date).map(item => item.title)
    expect(titles(both, next)).not.toContain(pause.name)
    await both.change({ type: 'allow', rule: permanent })
    const restored = ready(await loadFood(source))
    expect(restored.plan.exclusions).toEqual([pause])
    expect(titles(restored, '2028-03-04')).toContain(pause.name)
    expect(titles(restored, sunday)).not.toContain(pause.name)
    expect(titles(restored, sunday)).toContain('Tortilla de espinaca')
    expect(titles(restored, next)).toContain(pause.name)
  })
})

describe('Dietas y alergias del perfil', () => {
  it('impide reabrir un menú guardado si la semana aceptada contradice las restricciones actuales', async () => {
    const source = account()
    const initial = await start(source)
    expect(initial.day(monday).planned[0].ingredients).toContain('huevo')
    for (const preferences of [{ diet: 'Vegana' }, { allergies: ['Huevo'] }]) {
      const changed = structuredClone(source)
      Object.assign(changed.view.snapshot.answers, preferences)
      await expect(loadFood(changed)).rejects.toThrow(/restricciones/)
    }
    expect(ready(await loadFood(source)).day(monday).planned).toEqual(initial.day(monday).planned)
  })

  it.each([
    { diet: 'Variada', allergies: ['Leche'], blocked: ['leche', 'yogur de leche'], allowed: 'pollo' },
    { diet: 'Vegetariana', allergies: ['Nueces'], blocked: ['trucha', 'pollo', 'nueces'], allowed: 'yogur de leche' },
    { diet: 'Vegana', allergies: ['Gluten'], blocked: ['huevo', 'pollo', 'trucha', 'leche', 'yogur de leche',
      'pan de trigo', 'pasta de trigo'], allowed: 'nueces' },
  ])('respeta $diet y $allergies en las alternativas, compras y revisión del lunes', async ({
    diet, allergies, blocked, allowed,
  }) => {
    const source = account({ diet, allergies })
    const state = await start(source)
    const rule = { kind: 'ingredient', name: 'leche', from: sunday, duration: 'week' } as const
    const paused = ready(await state.change({ type: 'exclude', rule }))
    await paused.change({ type: 'period', period: { start: monday, days: 14 } })
    const extended = ready(await loadFood(source))
    const options = offers(extended, next).flatMap(item => item.ingredients)
    const shopping = extended.purchases.general.map(item => item.ingredient)
    expect(options).toContain(allowed)
    for (const ingredient of blocked) {
      expect(options).not.toContain(ingredient)
      expect(shopping).not.toContain(ingredient)
    }
    const review = extended.review({
      ...extended.draft(extended.day(next).planned[0].id), source: 'text',
      ingredients: recipeAmounts({ ingredients: [blocked[0]] }, 1), ingredientsVerified: true, estimatedKcal: 100,
    })
    expect(review.issues).toEqual(['restriction'])
    await expect(extended.confirm(review, true)).rejects.toThrow(/revisión/)
    expect(ready(await loadFood(source)).day(next).entries).toEqual([])
  })

  it('revierte la exclusión que dejaría sin desayuno compatible a un perfil vegano con alergias', async () => {
    const source = account({ diet: 'Vegana', allergies: ['Gluten', 'Nueces'] })
    let state = await start(source)
    const breakfast = state.day(leap).planned[0]
    const exclude = (name: string) => state.change({
      type: 'exclude', rule: { kind: 'dish', name, from: leap, duration: 'week' },
    })
    const alternatives = state.alternatives(breakfast.id)
    expect(alternatives.length).toBeGreaterThan(0)
    for (const alternative of alternatives) state = ready(await exclude(alternative.title))
    await expect(exclude(breakfast.title)).rejects.toThrow(/Sin opciones compatibles/)
    const restored = ready(await loadFood(source))
    expect(restored.plan.exclusions).toEqual(state.plan.exclusions)
    expect(restored.day(leap).planned[0]).toEqual(breakfast)
    expect(restored.alternatives(breakfast.id)).toEqual([])
  })
})
